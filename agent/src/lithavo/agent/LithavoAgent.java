package lithavo.agent;

import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.IntBuffer;
import java.security.ProtectionDomain;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;

/**
 * Agent Java de Lithavo Launcher.
 *
 * Il ajoute un bouton « Menu Lithavo » sur l'écran titre et le menu pause, et surveille un raccourci
 * clavier, pour ouvrir le Menu Lithavo (une fenêtre du launcher affichée par-dessus le jeu).
 *
 * Principes :
 *  - aucune classe du jeu n'est modifiée : le transformeur se contente de lire les classes chargées
 *    pour reconnaître l'écran titre et le menu pause à leurs clés de traduction ;
 *  - tout le reste passe par la réflexion, en se basant sur les signatures (et non sur les noms,
 *    qui changent selon la version et le loader) ;
 *  - toute erreur est interceptée : au pire, le bouton n'apparaît pas, le jeu n'est jamais affecté.
 */
public final class LithavoAgent {

  static Instrumentation inst;
  static Bridge bridge;

  /** Noms (forme « a.b.C ») des classes reconnues comme écran titre ou menu pause */
  static final Set<String> titleNames = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());
  static final Set<String> pauseNames = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());
  static final Map<String, ClassLoader> loaders = new ConcurrentHashMap<String, ClassLoader>();

  // État découvert à l'exécution
  static Object mc;
  static Class<?> screenBase;
  /** Chemins vers l'écran affiché : [champ intermédiaire ou null, champ de type Screen] */
  static final List<Field[]> screenPaths = new ArrayList<Field[]>();
  static Method scheduleMethod;
  static Field fpsField;
  static Field fpsStatic;

  // Raccourci clavier
  static int keyGlfw = 298; // F9
  static int keyLwjgl2 = 67; // F9
  static int keySdl = 66; // F9
  static boolean glfw;
  static boolean sdl;
  static Method sdlFocus, sdlKeyState, sdlWinPos, sdlWinSize, sdlWinFlags, sdlRaise, sdlRestore, sdlGetWindows;
  static volatile long sdlWindow;
  static Method glfwGetCurrentContext, glfwGetKey, glfwGetWindowPos, glfwGetWindowSize, glfwGetWindowMonitor, glfwGetWindowAttrib,
      glfwFocusWindow, glfwRestoreWindow;
  static Method lwKeyDown, lwX, lwY, lwW, lwH, lwFullscreen, lwActive;
  static volatile boolean keyWasDown;

  // Bouton
  static volatile Object button;
  static volatile Object buttonScreen;
  static volatile List<?> buttonList;
  static volatile boolean pending;
  static volatile boolean buttonUnsupported;
  static final List<Field> clickFields = new ArrayList<Field>();
  static Object lastClickValue;

  static final Set<String> logged = new HashSet<String>();

  /** Libellé du bouton en jeu, dans la langue du launcher (4e argument de l'agent). */
  static String buttonLabel = "Menu Lithavo";

  public static void premain(String args, Instrumentation instrumentation) {
    try {
      inst = instrumentation;
      int port = 0;
      String token = "";
      if (args != null) {
        String[] p = args.split(":");
        if (p.length > 0 && p[0].length() > 0) port = Integer.parseInt(p[0]);
        if (p.length > 1) token = p[1];
        if (p.length > 2) setHotkey(p[2]);
        if (p.length > 3 && "en".equals(p[3])) buttonLabel = "Lithavo Menu";
      }
      instrumentation.addTransformer(new Scanner(), false);
      if (port > 0) bridge = new Bridge(port, token);
      Thread t = new Thread(new Runnable() {
        public void run() {
          loop();
        }
      }, "Lithavo-Agent");
      t.setDaemon(true);
      t.start();
      log("agent chargé (raccourci " + (args != null && args.split(":").length > 2 ? args.split(":")[2] : "F9") + ")");
    } catch (Throwable e) {
      log("initialisation impossible : " + e);
    }
  }

  static void setHotkey(String name) {
    if (name.matches("F([6-9]|10)")) {
      int n = Integer.parseInt(name.substring(1));
      keyGlfw = 289 + n; // GLFW_KEY_F1 = 290
      keyLwjgl2 = 58 + n; // KEY_F6 = 64 … KEY_F10 = 68
      keySdl = 57 + n; // SDL_SCANCODE_F6 = 63 … F10 = 67
    }
  }

  // Sortie standard du processus en UTF-8 (le launcher lit les journaux en UTF-8 ; la console Java
  // utilise sinon l'encodage du système tant que le jeu ne l'a pas redirigée vers ses journaux).
  static java.io.PrintStream out;

  static synchronized void log(String s) {
    if (out == null) {
      try {
        out = new java.io.PrintStream(new java.io.FileOutputStream(java.io.FileDescriptor.out), true, "UTF-8");
      } catch (Throwable t) {
        out = System.out;
      }
    }
    out.println("[Lithavo] " + s);
  }

  static void logOnce(String key, Throwable t) {
    synchronized (logged) {
      if (!logged.add(key)) return;
    }
    Throwable c = t;
    while (c.getCause() != null && c != c.getCause()) c = c.getCause();
    log(key + " : " + c);
  }

  // ------------------------------------------------------------------ repérage des classes

  static final byte[] SINGLE = bytes("menu.singleplayer");
  static final byte[] MULTI = bytes("menu.multiplayer");
  static final byte[] RETURN = bytes("menu.returnToGame");

  static byte[] bytes(String s) {
    try {
      return s.getBytes("UTF-8");
    } catch (Exception e) {
      return new byte[0];
    }
  }

  static boolean contains(byte[] hay, byte[] needle) {
    int n = needle.length;
    byte first = needle[0];
    outer:
    for (int i = 0, max = hay.length - n; i <= max; i++) {
      if (hay[i] != first) continue;
      for (int j = 1; j < n; j++) if (hay[i + j] != needle[j]) continue outer;
      return true;
    }
    return false;
  }

  /** Lit les classes au chargement, sans jamais les modifier (renvoie toujours null). */
  static final class Scanner implements ClassFileTransformer {
    public byte[] transform(ClassLoader loader, String name, Class<?> redefined, ProtectionDomain pd, byte[] b) {
      try {
        if (name == null || b == null || redefined != null || loader == null) return null;
        if (name.startsWith("java/") || name.startsWith("javax/") || name.startsWith("jdk/") || name.startsWith("sun/") || name.startsWith("com/sun/")
            || name.startsWith("org/lwjgl/") || name.startsWith("com/google/") || name.startsWith("io/netty/") || name.startsWith("it/unimi/")
            || name.startsWith("org/apache/") || name.startsWith("org/slf4j/") || name.startsWith("org/objectweb/") || name.startsWith("lithavo/agent/")) return null;
        boolean pause = contains(b, RETURN);
        boolean title = contains(b, SINGLE) && contains(b, MULTI);
        if (!pause && !title) return null;
        String dotted = name.replace('/', '.');
        loaders.put(dotted, loader);
        if (title) titleNames.add(dotted);
        if (pause) pauseNames.add(dotted);
      } catch (Throwable t) {
        // jamais d'exception vers la JVM
      }
      return null;
    }
  }

  // ------------------------------------------------------------------ boucle principale

  static void loop() {
    long lastKey = 0, lastStats = 0;
    while (true) {
      try {
        if (mc == null) discover();
        if (mc != null) {
          long now = System.currentTimeMillis();
          Object scr = currentScreen();
          String kind = kindOf(scr);
          if (kind != null && !buttonUnsupported) ensureButton(scr, kind);
          if (TEST.length() > 0 && testStage < 10) testStep(scr, kind);
          pollLegacyClick(scr);
          if (now - lastKey >= 60) {
            lastKey = now;
            runOnGameOrHere(KEY_TASK);
          }
          if (now - lastStats >= 1000) {
            lastStats = now;
            runOnGameOrHere(STATS_TASK);
          }
        }
      } catch (Throwable t) {
        logOnce("boucle", t);
      }
      try {
        Thread.sleep(mc == null ? 250 : 30);
      } catch (InterruptedException e) {
        return;
      }
    }
  }

  /** Trouve l'instance Minecraft à partir d'une classe d'écran titre détectée. */
  static int discoverAttempts;

  static void discover() {
    if (!titleNames.isEmpty() && ++discoverAttempts == 120) log("écran titre repéré (" + titleNames + ") mais l'instance du jeu reste introuvable");
    for (String name : new ArrayList<String>(titleNames)) {
      try {
        ClassLoader cl = loaders.get(name);
        // La réflexion qui suit charge des classes du jeu : certains chargeurs (Forge, NeoForge)
        // transforment ces classes en s'appuyant sur le chargeur de contexte du fil courant.
        // Le fil de l'agent adopte donc celui du jeu, pour un comportement identique au sien.
        Thread.currentThread().setContextClassLoader(cl);
        Class<?> c = Class.forName(name, false, cl);
        if (init(c)) return;
      } catch (Throwable t) {
        logOnce("détection " + name, t);
      }
    }
  }

  static boolean init(Class<?> screenCls) throws Exception {
    for (Class<?> k = screenCls; k != null && k != Object.class; k = k.getSuperclass()) {
      for (Field f : k.getDeclaredFields()) {
        if (Modifier.isStatic(f.getModifiers())) continue;
        Class<?> t = f.getType();
        if (t.isPrimitive() || t.isArray() || t.getName().startsWith("java.")) continue;
        Field single = null;
        for (Field g : t.getDeclaredFields()) {
          if (Modifier.isStatic(g.getModifiers()) && g.getType() == t) {
            single = g;
            break;
          }
        }
        if (single == null) continue;
        open(t);
        open(k);
        single.setAccessible(true);
        Object instance = single.get(null);
        if (instance == null) return false; // pas encore construit : on réessaiera
        List<Field[]> paths = new ArrayList<Field[]>();
        // Jusqu'à la 1.21 : Minecraft.screen ; depuis 26.1 : Minecraft.gui.screen
        for (Class<?> m = t; m != null && m != Object.class; m = m.getSuperclass()) {
          for (Field g : m.getDeclaredFields()) {
            if (!Modifier.isStatic(g.getModifiers()) && g.getType() == k) {
              g.setAccessible(true);
              paths.add(new Field[] {null, g});
            }
          }
        }
        if (paths.isEmpty()) {
          for (Class<?> m = t; m != null && m != Object.class; m = m.getSuperclass()) {
            for (Field h : m.getDeclaredFields()) {
              Class<?> ht = h.getType();
              if (Modifier.isStatic(h.getModifiers()) || ht.isPrimitive() || ht.isArray() || ht.getName().startsWith("java.") || ht == k) continue;
              for (Class<?> q = ht; q != null && q != Object.class; q = q.getSuperclass()) {
                for (Field g : q.getDeclaredFields()) {
                  if (!Modifier.isStatic(g.getModifiers()) && g.getType() == k) {
                    open(q);
                    h.setAccessible(true);
                    g.setAccessible(true);
                    paths.add(new Field[] {h, g});
                  }
                }
              }
            }
          }
        }
        if (paths.isEmpty()) continue;
        screenBase = k;
        screenPaths.addAll(paths);
        mc = instance;
        initGameThread(t);
        initInput();
        initFps(t);
        log("Minecraft détecté (" + t.getName() + ", " + (sdl ? "SDL3" : glfw ? "GLFW" : lwKeyDown != null ? "LWJGL 2" : "clavier inconnu") + ")");
        if (bridge != null) bridge.send("{\"type\":\"ready\",\"hotkey\":" + (sdl || glfw || lwKeyDown != null) + "}");
        return true;
      }
    }
    return false;
  }

  /** Ouvre tous les paquets d'un module nommé (Forge/NeoForge récents) pour permettre la réflexion. */
  static final Set<Object> openedModules = new HashSet<Object>();

  @SuppressWarnings({"unchecked", "rawtypes"})
  static void open(Class<?> c) {
    try {
      Method getModule = Class.class.getMethod("getModule");
      Object mod = getModule.invoke(c);
      if (!openedModules.add(mod)) return;
      Class<?> moduleCls = Class.forName("java.lang.Module");
      if (!(Boolean) moduleCls.getMethod("isNamed").invoke(mod)) return;
      Object me = getModule.invoke(LithavoAgent.class);
      Set<String> pkgs = (Set<String>) moduleCls.getMethod("getPackages").invoke(mod);
      Map opens = new HashMap();
      for (String p : pkgs) opens.put(p, Collections.singleton(me));
      Method redefine = Instrumentation.class.getMethod("redefineModule", moduleCls, Set.class, Map.class, Map.class, Set.class, Map.class);
      redefine.invoke(inst, mod, Collections.emptySet(), Collections.emptyMap(), opens, Collections.emptySet(), Collections.emptyMap());
    } catch (NoSuchMethodException e) {
      // Java 8 : pas de modules
    } catch (Throwable t) {
      logOnce("ouverture du module", t);
    }
  }

  static void initGameThread(Class<?> mcCls) {
    if (mc instanceof Executor) return; // 1.14+ : Minecraft est un Executor du thread de rendu
    for (Method m : mcCls.getMethods()) {
      Class<?>[] p = m.getParameterTypes();
      if (p.length == 1 && p[0] == Runnable.class && m.getReturnType() != void.class && !Modifier.isStatic(m.getModifiers())) {
        scheduleMethod = m; // 1.8 – 1.13 : addScheduledTask(Runnable)
        return;
      }
    }
  }

  /**
   * Lecture du clavier et de la fenêtre : sur le thread du jeu si possible. Avec LWJGL 2 (1.7.10,
   * sans file de tâches), ces lectures sont de simples accès à des tampons et peuvent se faire ici.
   */
  static void runOnGameOrHere(Runnable r) {
    if (runOnGame(r)) return;
    if (!sdl && !glfw) r.run();
  }

  static boolean runOnGame(Runnable r) {
    try {
      if (mc instanceof Executor) {
        ((Executor) mc).execute(r);
        return true;
      }
      if (scheduleMethod != null) {
        scheduleMethod.invoke(mc, r);
        return true;
      }
    } catch (Throwable t) {
      logOnce("planification", t);
    }
    return false;
  }

  static void initInput() {
    ClassLoader cl = mc.getClass().getClassLoader();
    try {
      // Minecraft 26.1+ : SDL3
      Class<?> k = Class.forName("org.lwjgl.sdl.SDLKeyboard", false, cl);
      Class<?> v = Class.forName("org.lwjgl.sdl.SDLVideo", false, cl);
      sdlFocus = k.getMethod("SDL_GetKeyboardFocus");
      sdlKeyState = k.getMethod("SDL_GetKeyboardState");
      sdlWinPos = v.getMethod("SDL_GetWindowPosition", long.class, IntBuffer.class, IntBuffer.class);
      sdlWinSize = v.getMethod("SDL_GetWindowSize", long.class, IntBuffer.class, IntBuffer.class);
      sdlWinFlags = v.getMethod("SDL_GetWindowFlags", long.class);
      sdlRaise = v.getMethod("SDL_RaiseWindow", long.class);
      sdlRestore = v.getMethod("SDL_RestoreWindow", long.class);
      sdlGetWindows = v.getMethod("SDL_GetWindows");
      sdl = true;
      return;
    } catch (ClassNotFoundException e) {
      // pas de SDL : GLFW ou LWJGL 2
    } catch (Throwable t) {
      logOnce("SDL", t);
    }
    try {
      Class<?> g = Class.forName("org.lwjgl.glfw.GLFW", false, cl);
      glfwGetCurrentContext = g.getMethod("glfwGetCurrentContext");
      glfwGetKey = g.getMethod("glfwGetKey", long.class, int.class);
      glfwGetWindowPos = g.getMethod("glfwGetWindowPos", long.class, int[].class, int[].class);
      glfwGetWindowSize = g.getMethod("glfwGetWindowSize", long.class, int[].class, int[].class);
      glfwGetWindowMonitor = g.getMethod("glfwGetWindowMonitor", long.class);
      glfwGetWindowAttrib = g.getMethod("glfwGetWindowAttrib", long.class, int.class);
      glfwRestoreWindow = g.getMethod("glfwRestoreWindow", long.class);
      try {
        glfwFocusWindow = g.getMethod("glfwFocusWindow", long.class);
      } catch (NoSuchMethodException e) {
        // GLFW < 3.2
      }
      glfw = true;
      return;
    } catch (ClassNotFoundException e) {
      // pas de GLFW : LWJGL 2
    } catch (Throwable t) {
      logOnce("GLFW", t);
    }
    try {
      Class<?> k = Class.forName("org.lwjgl.input.Keyboard", false, cl);
      lwKeyDown = k.getMethod("isKeyDown", int.class);
      Class<?> d = Class.forName("org.lwjgl.opengl.Display", false, cl);
      lwX = d.getMethod("getX");
      lwY = d.getMethod("getY");
      lwW = d.getMethod("getWidth");
      lwH = d.getMethod("getHeight");
      lwFullscreen = d.getMethod("isFullscreen");
      lwActive = d.getMethod("isActive");
    } catch (Throwable t) {
      logOnce("clavier", t);
    }
  }

  static void initFps(Class<?> mcCls) {
    Field only = null;
    int count = 0;
    for (Field f : mcCls.getDeclaredFields()) {
      int m = f.getModifiers();
      if (f.getType() == int.class && Modifier.isStatic(m) && !Modifier.isFinal(m)) {
        only = f;
        count++;
      }
    }
    if (count == 1) {
      try {
        only.setAccessible(true);
        fpsStatic = only;
        return;
      } catch (Throwable t) {
        // champ inaccessible : on essaie la chaîne de débogage
      }
    }
    for (Class<?> c = mcCls; c != null && c != Object.class; c = c.getSuperclass()) {
      for (Field f : c.getDeclaredFields()) {
        if (f.getType() == String.class && !Modifier.isStatic(f.getModifiers())) {
          try {
            f.setAccessible(true);
            Object v = f.get(mc);
            if (v instanceof String && ((String) v).matches("^\\d+ fps.*")) {
              fpsField = f;
              return;
            }
          } catch (Throwable t) {
            // champ illisible
          }
        }
      }
    }
  }

  static int readFps() {
    try {
      if (fpsStatic != null) return fpsStatic.getInt(null);
      if (fpsField == null) initFps(mc.getClass());
      if (fpsStatic != null) return fpsStatic.getInt(null);
      if (fpsField == null) return -1;
      String s = (String) fpsField.get(mc);
      if (s == null) return -1;
      int i = s.indexOf(' ');
      return Integer.parseInt(s.substring(0, i));
    } catch (Throwable t) {
      return -1;
    }
  }

  static Object currentScreen() {
    for (Field[] p : screenPaths) {
      try {
        Object holder = p[0] == null ? mc : p[0].get(mc);
        if (holder == null) continue;
        Object v = p[1].get(holder);
        if (v != null) return v;
      } catch (Throwable t) {
        // ignoré
      }
    }
    return null;
  }

  static String kindOf(Object scr) {
    if (scr == null) return null;
    for (Class<?> c = scr.getClass(); c != null && c != Object.class; c = c.getSuperclass()) {
      String n = c.getName();
      if (titleNames.contains(n)) return "title";
      if (pauseNames.contains(n)) return "pause";
    }
    return null;
  }

  // ------------------------------------------------------------------ raccourci et statistiques

  static final Runnable KEY_TASK = new Runnable() {
    public void run() {
      try {
        boolean down;
        if (sdl) {
          long w = (Long) sdlFocus.invoke(null);
          if (w == 0) {
            keyWasDown = false;
            return; // le jeu n'a pas le focus clavier
          }
          sdlWindow = w;
          ByteBuffer st = (ByteBuffer) sdlKeyState.invoke(null);
          down = st != null && st.capacity() > keySdl && st.get(keySdl) != 0;
        } else if (glfw) {
          long w = (Long) glfwGetCurrentContext.invoke(null);
          if (w == 0) return;
          down = (Integer) glfwGetKey.invoke(null, w, keyGlfw) == 1;
        } else if (lwKeyDown != null) {
          down = (Boolean) lwKeyDown.invoke(null, keyLwjgl2);
        } else return;
        if (down && !keyWasDown) openMenu("hotkey");
        keyWasDown = down;
      } catch (Throwable t) {
        logOnce("raccourci", t);
      }
    }
  };

  static final Runnable STATS_TASK = new Runnable() {
    public void run() {
      try {
        if (bridge == null) return;
        StringBuilder sb = new StringBuilder("{\"type\":\"stats\",\"fps\":").append(readFps());
        long sw = sdl ? sdlHandle() : 0;
        if (sw != 0) {
          IntBuffer x = intBuf(), y = intBuf(), ww = intBuf(), hh = intBuf();
          sdlWinPos.invoke(null, sw, x, y);
          sdlWinSize.invoke(null, sw, ww, hh);
          long flags = (Long) sdlWinFlags.invoke(null, sw);
          sb.append(",\"win\":{\"x\":").append(x.get(0)).append(",\"y\":").append(y.get(0)).append(",\"w\":").append(ww.get(0)).append(",\"h\":").append(hh.get(0))
              .append(",\"fullscreen\":").append((flags & 0x1L) != 0).append(",\"focused\":").append((flags & 0x200L) != 0).append(",\"iconified\":")
              .append((flags & 0x40L) != 0).append(",\"dpiAware\":true}");
        } else if (glfw) {
          long w = (Long) glfwGetCurrentContext.invoke(null);
          if (w != 0) {
            int[] x = new int[1], y = new int[1], ww = new int[1], hh = new int[1];
            glfwGetWindowPos.invoke(null, w, x, y);
            glfwGetWindowSize.invoke(null, w, ww, hh);
            boolean full = (Long) glfwGetWindowMonitor.invoke(null, w) != 0L;
            boolean focused = (Integer) glfwGetWindowAttrib.invoke(null, w, 0x00020001) == 1;
            boolean iconified = (Integer) glfwGetWindowAttrib.invoke(null, w, 0x00020002) == 1;
            sb.append(",\"win\":{\"x\":").append(x[0]).append(",\"y\":").append(y[0]).append(",\"w\":").append(ww[0]).append(",\"h\":").append(hh[0])
                .append(",\"fullscreen\":").append(full).append(",\"focused\":").append(focused).append(",\"iconified\":").append(iconified)
                .append(",\"dpiAware\":true}");
          }
        } else if (lwX != null) {
          sb.append(",\"win\":{\"x\":").append(lwX.invoke(null)).append(",\"y\":").append(lwY.invoke(null)).append(",\"w\":").append(lwW.invoke(null))
              .append(",\"h\":").append(lwH.invoke(null)).append(",\"fullscreen\":").append(lwFullscreen.invoke(null)).append(",\"focused\":")
              .append(lwActive.invoke(null)).append(",\"iconified\":false,\"dpiAware\":false}");
        }
        Object scr = currentScreen();
        String kind = kindOf(scr);
        sb.append(",\"screen\":\"").append(kind == null ? (scr == null ? "game" : "other") : kind).append("\"}");
        bridge.send(sb.toString());
      } catch (Throwable t) {
        logOnce("statistiques", t);
      }
    }
  };

  static IntBuffer intBuf() {
    return ByteBuffer.allocateDirect(4).order(ByteOrder.nativeOrder()).asIntBuffer();
  }

  /** Fenêtre SDL du jeu : la dernière qui a eu le focus clavier, sinon la première fenêtre SDL. */
  static long sdlHandle() {
    long w = sdlWindow;
    if (w != 0) return w;
    try {
      Object pb = sdlGetWindows.invoke(null);
      if (pb != null && (Integer) pb.getClass().getMethod("remaining").invoke(pb) > 0) {
        w = (Long) pb.getClass().getMethod("get", int.class).invoke(pb, 0);
        sdlWindow = w;
      }
    } catch (Throwable t) {
      logOnce("fenêtre SDL", t);
    }
    return w;
  }

  /** Ramène la fenêtre du jeu au premier plan (après la fermeture du Menu Lithavo). */
  static final Runnable FOCUS_TASK = new Runnable() {
    public void run() {
      try {
        if (sdl) {
          long w = sdlHandle();
          if (w == 0) return;
          if (((Long) sdlWinFlags.invoke(null, w) & 0x40L) != 0) sdlRestore.invoke(null, w);
          sdlRaise.invoke(null, w);
          return;
        }
        if (!glfw) return;
        long w = (Long) glfwGetCurrentContext.invoke(null);
        if (w == 0) return;
        if ((Integer) glfwGetWindowAttrib.invoke(null, w, 0x00020002) == 1) glfwRestoreWindow.invoke(null, w);
        if (glfwFocusWindow != null) glfwFocusWindow.invoke(null, w);
      } catch (Throwable t) {
        logOnce("premier plan", t);
      }
    }
  };

  static long lastOpen;

  static void openMenu(String source) {
    long now = System.currentTimeMillis();
    if (now - lastOpen < 600) return;
    lastOpen = now;
    if (bridge != null) bridge.send("{\"type\":\"open\",\"source\":\"" + source + "\"}");
  }

  static void onCommand(String line) {
    if (line.contains("\"focus\"")) runOnGame(FOCUS_TASK);
  }

  // ------------------------------------------------------------------ test automatique (développement)
  // -Dlithavo.agenttest=pause : une fois le bouton posé sur l'écran titre, l'agent ouvre le vrai menu
  // pause de la version, vérifie que le bouton y est ajouté et l'écrit dans la sortie du jeu. Aucun
  // effet sans cette propriété.

  static final String TEST = System.getProperty("lithavo.agenttest", "");
  static volatile int testStage;
  static long testAt;

  static void testStep(Object scr, String kind) {
    long now = System.currentTimeMillis();
    switch (testStage) {
      case 0:
        if ("title".equals(kind) && button != null && buttonScreen == scr) {
          log("[test] bouton sur l'écran titre : ok (" + scr.getClass().getName() + ")");
          testStage = 1;
          testAt = now;
        } else if (testAt == 0) testAt = now;
        else if (now - testAt > 120000) {
          log("[test] bouton absent de l'écran titre après 2 min (écran : " + (scr == null ? "aucun" : scr.getClass().getName()) + ")");
          testStage = 9;
        }
        break;
      case 1:
        if (now - testAt < 1500) break;
        testStage = 2;
        testAt = now;
        runOnGame(new Runnable() {
          public void run() {
            try {
              openPauseForTest();
            } catch (Throwable t) {
              Throwable c = t;
              while (c.getCause() != null && c != c.getCause()) c = c.getCause();
              log("[test] ouverture du menu pause impossible : " + c);
              testStage = 9;
            }
          }
        });
        break;
      case 2:
        if ("pause".equals(kind) && button != null && buttonScreen == scr) {
          log("[test] bouton dans le menu pause : ok (" + scr.getClass().getName() + ")");
          testStage = 3;
          testAt = now;
        } else if (now - testAt > 15000) {
          log("[test] bouton absent du menu pause après 15 s (écran : " + (scr == null ? "aucun" : scr.getClass().getName()) + ", type " + kind + ")");
          testStage = 9;
        }
        break;
      case 3:
        if (now - testAt > 2000) testStage = 9;
        break;
      case 9:
        log("[test] terminé");
        testStage = 10;
        break;
      default:
        break;
    }
  }

  /** Noms connus du menu pause : mojmap (Forge 1.17+, NeoForge), intermediary (Fabric, Quilt), MCP (Forge ancien). */
  static final String[] PAUSE_CANDIDATES = {
    "net.minecraft.client.gui.screens.PauseScreen", "net.minecraft.class_433", "net.minecraft.client.gui.screen.IngameMenuScreen",
    "net.minecraft.client.gui.GuiIngameMenu",
  };

  static Class<?> findPauseClass() throws Exception {
    ClassLoader cl = screenBase.getClassLoader();
    for (String n : new ArrayList<String>(pauseNames)) {
      Class<?> c = Class.forName(n, false, loaders.containsKey(n) ? loaders.get(n) : cl);
      if (screenBase.isAssignableFrom(c) && c != screenBase) return c;
    }
    for (String n : PAUSE_CANDIDATES) {
      try {
        Class<?> c = Class.forName(n, true, cl);
        if (screenBase.isAssignableFrom(c)) return c;
      } catch (ClassNotFoundException e) {
        // nom absent de cette distribution
      }
    }
    // Jeu sans remappage (vanilla) : classe repérée dans le jar à sa clé de traduction
    java.security.CodeSource cs = screenBase.getProtectionDomain().getCodeSource();
    if (cs == null || cs.getLocation() == null) throw new IllegalStateException("jar du jeu introuvable");
    java.io.File jar = new java.io.File(cs.getLocation().toURI());
    java.util.zip.ZipFile zip = new java.util.zip.ZipFile(jar);
    try {
      java.util.Enumeration<? extends java.util.zip.ZipEntry> en = zip.entries();
      while (en.hasMoreElements()) {
        java.util.zip.ZipEntry e = en.nextElement();
        String n = e.getName();
        if (!n.endsWith(".class") || n.indexOf('$') >= 0 || e.getSize() > 200000) continue;
        java.io.InputStream in = zip.getInputStream(e);
        java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        for (int r; (r = in.read(buf)) > 0;) bo.write(buf, 0, r);
        in.close();
        if (!contains(bo.toByteArray(), RETURN)) continue;
        Class<?> c = Class.forName(n.substring(0, n.length() - 6).replace('/', '.'), true, cl);
        if (screenBase.isAssignableFrom(c) && c != screenBase) return c;
      }
    } finally {
      zip.close();
    }
    throw new IllegalStateException("classe du menu pause introuvable");
  }

  /** setScreen selon les mappages : mojmap, MCP, intermediary (Fabric/Quilt), SRG (Forge 1.17+). */
  static final List<String> SET_SCREEN_NAMES = java.util.Arrays.asList("setScreen", "displayGuiScreen", "method_1507", "m_91152_");

  static String desc(Class<?> c) {
    return c.isPrimitive() ? (c == void.class ? "V" : c == boolean.class ? "Z" : c == int.class ? "I" : "?") : "L" + c.getName().replace('.', '/') + ";";
  }

  /**
   * Méthode qui affiche un écran. Plusieurs méthodes de Minecraft prennent un écran (setScreen,
   * clearLevel, disconnect…) : à défaut de nom connu, on lit le bytecode de la classe pour garder
   * celle qui écrit le champ de l'écran affiché.
   */
  static Method findSetScreen() throws Exception {
    List<Method> cands = new ArrayList<Method>();
    for (Class<?> k = mc.getClass(); k != null && k != Object.class; k = k.getSuperclass()) {
      for (Method m : k.getDeclaredMethods()) {
        Class<?>[] p = m.getParameterTypes();
        if (Modifier.isStatic(m.getModifiers()) || m.getReturnType() != void.class || p.length != 1 || p[0] == Object.class) continue;
        if (p[0].isAssignableFrom(screenBase)) cands.add(m);
      }
    }
    for (Method m : cands) if (SET_SCREEN_NAMES.contains(m.getName())) return m;
    if (cands.size() == 1) return cands.get(0);
    Field target = null;
    for (Field[] p : screenPaths) if (p[0] == null) target = p[1];
    if (target == null) throw new IllegalStateException("champ de l'écran introuvable");
    Class<?> owner = target.getDeclaringClass();
    java.io.InputStream in = owner.getClassLoader().getResourceAsStream(owner.getName().replace('.', '/') + ".class");
    if (in == null) throw new IllegalStateException("bytecode de " + owner.getName() + " illisible");
    java.io.DataInputStream d = new java.io.DataInputStream(new java.io.BufferedInputStream(in));
    Set<String> writers = new HashSet<String>();
    try {
      d.readInt();
      d.readUnsignedShort();
      d.readUnsignedShort();
      int n = d.readUnsignedShort();
      String[] utf = new String[n];
      int[] natName = new int[n], natDesc = new int[n], refNat = new int[n];
      boolean[] isField = new boolean[n];
      for (int i = 1; i < n; i++) {
        int tag = d.readUnsignedByte();
        switch (tag) {
          case 1: utf[i] = d.readUTF(); break;
          case 3: case 4: d.readInt(); break;
          case 5: case 6: d.readLong(); i++; break;
          case 7: case 8: case 16: case 19: case 20: d.readUnsignedShort(); break;
          case 9: isField[i] = true; d.readUnsignedShort(); refNat[i] = d.readUnsignedShort(); break;
          case 10: case 11: d.readUnsignedShort(); refNat[i] = d.readUnsignedShort(); break;
          case 12: natName[i] = d.readUnsignedShort(); natDesc[i] = d.readUnsignedShort(); break;
          case 15: d.readUnsignedByte(); d.readUnsignedShort(); break;
          case 17: case 18: d.readUnsignedShort(); d.readUnsignedShort(); break;
          default: throw new IllegalStateException("constante inconnue " + tag);
        }
      }
      String fdesc = desc(target.getType());
      Set<Integer> refs = new HashSet<Integer>();
      for (int i = 1; i < n; i++) {
        if (isField[i] && target.getName().equals(utf[natName[refNat[i]]]) && fdesc.equals(utf[natDesc[refNat[i]]])) refs.add(i);
      }
      d.readUnsignedShort();
      d.readUnsignedShort();
      d.readUnsignedShort();
      int ifaces = d.readUnsignedShort();
      for (int i = 0; i < ifaces; i++) d.readUnsignedShort();
      for (int pass = 0; pass < 2; pass++) {
        int count = d.readUnsignedShort();
        for (int i = 0; i < count; i++) {
          d.readUnsignedShort();
          String name = utf[d.readUnsignedShort()];
          String mdesc = utf[d.readUnsignedShort()];
          int attrs = d.readUnsignedShort();
          for (int a = 0; a < attrs; a++) {
            String an = utf[d.readUnsignedShort()];
            int len = d.readInt();
            byte[] body = new byte[len];
            d.readFully(body);
            if (pass == 1 && "Code".equals(an)) {
              for (int j = 8; j + 2 < len; j++) {
                if ((body[j] & 0xff) == 0xB5 && refs.contains(((body[j + 1] & 0xff) << 8) | (body[j + 2] & 0xff))) writers.add(name + mdesc);
              }
            }
          }
        }
      }
    } finally {
      d.close();
    }
    for (Method m : cands) if (writers.contains(m.getName() + "(" + desc(m.getParameterTypes()[0]) + ")V")) return m;
    throw new IllegalStateException("méthode d'affichage d'écran introuvable parmi " + cands.size() + " candidates");
  }

  static void openPauseForTest() throws Exception {
    Class<?> pause = findPauseClass();
    Method set = findSetScreen();
    set.setAccessible(true);
    log("[test] ouverture de " + pause.getName() + " via " + set.getName());
    Object scr = null;
    try {
      scr = pause.getDeclaredConstructor(boolean.class).newInstance(true);
    } catch (NoSuchMethodException e) {
      scr = pause.getDeclaredConstructor().newInstance();
    }
    try {
      set.invoke(mc, scr);
    } catch (java.lang.reflect.InvocationTargetException e) {
      // 1.21+ : le menu complet lit la connexion du joueur, absente sur l'écran titre ; on ouvre la
      // variante sans boutons (celle de F3+Échap), qui reste le même écran pour la détection.
      log("[test] menu complet impossible hors partie (" + e.getCause() + ") : variante sans boutons");
      set.invoke(mc, pause.getDeclaredConstructor(boolean.class).newInstance(false));
    }
  }

  // ------------------------------------------------------------------ bouton

  static List<List<Object>> screenLists(Object scr) {
    List<List<Object>> out = new ArrayList<List<Object>>();
    for (Class<?> c = screenBase; c != null && c != Object.class; c = c.getSuperclass()) {
      for (Field f : c.getDeclaredFields()) {
        if (Modifier.isStatic(f.getModifiers()) || !List.class.isAssignableFrom(f.getType())) continue;
        try {
          f.setAccessible(true);
          @SuppressWarnings("unchecked")
          List<Object> l = (List<Object>) f.get(scr);
          if (l != null) out.add(l);
        } catch (Throwable t) {
          // ignoré
        }
      }
    }
    return out;
  }

  static long lastAttempt;
  static Object lastAttemptScreen;

  static void ensureButton(final Object scr, final String kind) {
    if (pending) return;
    Object b = button;
    List<?> l = buttonList;
    if (b != null && buttonScreen == scr && l != null && containsRef(l, b)) return;
    long now = System.currentTimeMillis();
    if (scr == lastAttemptScreen && now - lastAttempt < 1000) return;
    lastAttempt = now;
    lastAttemptScreen = scr;
    pending = true;
    boolean ok = runOnGame(new Runnable() {
      public void run() {
        try {
          if (currentScreen() == scr) addButton(scr, kind);
        } catch (Throwable t) {
          logOnce("ajout du bouton", t);
        } finally {
          pending = false;
        }
      }
    });
    if (!ok) {
      pending = false;
      buttonUnsupported = true;
      log("bouton indisponible sur cette version (raccourci clavier uniquement)");
    }
  }

  static boolean containsRef(List<?> l, Object o) {
    try {
      for (Object e : l) if (e == o) return true;
    } catch (Throwable t) {
      // modification concurrente : on réessaiera
      return true;
    }
    return false;
  }

  /** Stratégie de création de bouton, déterminée une fois pour toutes à partir des widgets existants. */
  static Class<?> btnClass;
  static Method builder, bounds, build;
  static Constructor<?> ctorModern, ctorLegacy;
  static Class<?> pressIface;
  static Class<?> textType;

  static void addButton(Object scr, String kind) throws Exception {
    List<List<Object>> lists = screenLists(scr);
    Object ref = null;
    if (btnClass == null) {
      for (List<Object> l : lists) {
        for (Object e : new ArrayList<Object>(l)) {
          if (e != null && resolveStrategy(e.getClass())) {
            ref = e;
            break;
          }
        }
        if (btnClass != null) break;
      }
      if (btnClass == null) return; // écran pas encore initialisé, ou widgets inconnus : nouvel essai plus tard
    }
    List<List<Object>> targets = new ArrayList<List<Object>>();
    for (List<Object> l : lists) {
      for (Object e : l) {
        if (btnClass.isInstance(e)) {
          if (ref == null) ref = e;
          targets.add(l);
          break;
        }
      }
    }
    if (targets.isEmpty()) return;

    int x = 6, y = 6, w = 98, h = 20;
    String label = buttonLabel;
    Object btn;
    if (builder != null || ctorModern != null) {
      Object text = makeText(textType, label, ref);
      if (text == null) throw new IllegalStateException("texte du bouton impossible à créer");
      Object press = Proxy.newProxyInstance(pressIface.getClassLoader(), new Class<?>[] {pressIface}, new InvocationHandler() {
        public Object invoke(Object proxy, Method m, Object[] a) {
          if (m.getDeclaringClass() == Object.class) {
            if (m.getName().equals("equals")) return proxy == a[0];
            if (m.getName().equals("hashCode")) return System.identityHashCode(proxy);
            return "LithavoButton";
          }
          openMenu("button");
          return null;
        }
      });
      if (builder != null) {
        Object b = builder.invoke(null, text, press);
        b = bounds.invoke(b, x, y, w, h);
        btn = build.invoke(b);
      } else {
        btn = ctorModern.newInstance(x, y, w, h, text, press);
      }
    } else {
      btn = ctorLegacy.newInstance(0x53545241, x, y, w, h, label);
      clickFields.clear();
      for (Class<?> c = screenBase; c != null && c != Object.class; c = c.getSuperclass()) {
        for (Field f : c.getDeclaredFields()) {
          if (!Modifier.isStatic(f.getModifiers()) && !List.class.isAssignableFrom(f.getType()) && f.getType().isAssignableFrom(btnClass) && f.getType() != Object.class) {
            f.setAccessible(true);
            clickFields.add(f);
          }
        }
      }
    }
    for (List<Object> l : targets) l.add(btn);
    lastAttemptScreen = null;
    button = btn;
    buttonScreen = scr;
    buttonList = targets.get(0);
    lastClickValue = null;
    if (bridge != null) bridge.send("{\"type\":\"button\",\"screen\":\"" + kind + "\"}");
  }

  static boolean resolveStrategy(Class<?> start) {
    try {
      // 1.19.3+ : Button.builder(Component, OnPress).bounds(x, y, w, h).build()
      for (Class<?> c = start; c != null && c != Object.class; c = c.getSuperclass()) {
        for (Method m : c.getDeclaredMethods()) {
          if (!Modifier.isStatic(m.getModifiers()) || !Modifier.isPublic(m.getModifiers())) continue;
          Class<?>[] p = m.getParameterTypes();
          if (p.length != 2 || !isPress(p[1], c)) continue;
          Class<?> b = m.getReturnType();
          Method bo = null, bu = null;
          for (Method bm : b.getMethods()) {
            Class<?>[] bp = bm.getParameterTypes();
            if (bp.length == 4 && bp[0] == int.class && bp[1] == int.class && bp[2] == int.class && bp[3] == int.class && bm.getReturnType() == b) bo = bm;
            if (bp.length == 0 && c.isAssignableFrom(bm.getReturnType()) && bm.getReturnType() != Object.class) bu = bm;
          }
          if (bo != null && bu != null) {
            builder = m;
            bounds = bo;
            build = bu;
            pressIface = p[1];
            textType = p[0];
            btnClass = c;
            return true;
          }
        }
      }
      // 1.14 – 1.19.2 : new Button(x, y, w, h, texte, OnPress) ; le texte est le type renvoyé par getMessage()
      for (Class<?> c = start; c != null && c != Object.class; c = c.getSuperclass()) {
        for (Constructor<?> k : c.getConstructors()) {
          Class<?>[] p = k.getParameterTypes();
          if (p.length == 6 && p[0] == int.class && p[1] == int.class && p[2] == int.class && p[3] == int.class && isPress(p[5], c) && hasGetter(c, p[4])) {
            ctorModern = k;
            pressIface = p[5];
            textType = p[4];
            btnClass = c;
            return true;
          }
        }
      }
      // 1.7 – 1.13 : new GuiButton(id, x, y, w, h, texte)
      for (Class<?> c = start; c != null && c != Object.class; c = c.getSuperclass()) {
        for (Constructor<?> k : c.getConstructors()) {
          Class<?>[] p = k.getParameterTypes();
          if (p.length == 6 && p[0] == int.class && p[1] == int.class && p[2] == int.class && p[3] == int.class && p[4] == int.class && p[5] == String.class) {
            ctorLegacy = k;
            btnClass = c;
            return true;
          }
        }
      }
    } catch (Throwable t) {
      logOnce("analyse des boutons", t);
    }
    return false;
  }

  /** Vrai si la classe (ou une parente) expose une méthode sans paramètre renvoyant ce type (getMessage). */
  static boolean hasGetter(Class<?> c, Class<?> type) {
    if (type == String.class) return true;
    for (Method m : c.getMethods()) if (m.getParameterTypes().length == 0 && m.getReturnType() == type) return true;
    return false;
  }

  /** Interface fonctionnelle dont l'unique méthode reçoit le bouton (Button.OnPress). */
  static boolean isPress(Class<?> i, Class<?> button) {
    if (!i.isInterface()) return false;
    Method single = null;
    for (Method m : i.getMethods()) {
      if (!Modifier.isAbstract(m.getModifiers())) continue;
      if (single != null) return false;
      single = m;
    }
    return single != null && single.getParameterTypes().length == 1 && single.getParameterTypes()[0].isAssignableFrom(button);
  }

  /** Crée le libellé du bouton dans le type attendu (String, ou composant de texte selon la version). */
  static Object makeText(Class<?> type, String s, Object ref) {
    if (type == String.class) return s;
    Object best = null;
    int bestScore = 0;
    for (Method m : type.getDeclaredMethods()) {
      try {
        if (!Modifier.isStatic(m.getModifiers()) || !Modifier.isPublic(m.getModifiers())) continue;
        Class<?>[] p = m.getParameterTypes();
        if (p.length != 1 || p[0] != String.class || !type.isAssignableFrom(m.getReturnType())) continue;
        Object v = m.invoke(null, s);
        String str = String.valueOf(v);
        int score;
        if (str.contains("literal{") || str.contains("text='" + s + "'")) score = 3;
        else if (str.startsWith("translation{")) score = 1;
        else continue;
        if (score > bestScore) {
          best = v;
          bestScore = score;
        }
      } catch (Throwable t) {
        // méthode non adaptée
      }
    }
    if (best != null) return best;
    // Repli : constructeur (String) de la classe du libellé d'un bouton existant
    try {
      for (Method m : ref.getClass().getMethods()) {
        if (m.getParameterTypes().length == 0 && type.isAssignableFrom(m.getReturnType()) && m.getReturnType() != Object.class) {
          Object msg = m.invoke(ref);
          if (msg != null) {
            Constructor<?> k = msg.getClass().getConstructor(String.class);
            return k.newInstance(s);
          }
        }
      }
    } catch (Throwable t) {
      logOnce("libellé", t);
    }
    return null;
  }

  /** Anciennes versions : le clic est détecté via selectedButton (≤ 1.12) ou le focus (1.13). */
  static void pollLegacyClick(Object scr) {
    Object b = button;
    if (ctorLegacy == null || b == null || scr != buttonScreen) return;
    try {
      Object hit = null;
      for (Field f : clickFields) {
        Object v = f.get(scr);
        if (v == b) {
          hit = v;
          f.set(scr, null);
        }
      }
      if (hit != null && lastClickValue != hit) openMenu("button");
      lastClickValue = hit;
    } catch (Throwable t) {
      logOnce("clic", t);
    }
  }
}
