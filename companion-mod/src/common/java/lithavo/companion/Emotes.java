package lithavo.companion;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Émotes Lithavo : animations décrites par images clés dans la configuration écrite par le launcher (même format et
 * même calcul que l'aperçu du launcher, src/shared/emotes.ts). Lancées depuis la roue des émotes (touche choisie dans
 * le launcher). Rien n'est envoyé au serveur Minecraft : les autres joueurs Lithavo les reçoivent par l'API (Others).
 */
public final class Emotes {
    /** Pistes : head, body, rightArm, leftArm, rightLeg, leftLeg, root. */
    static final String[] PARTS = {"head", "body", "rightArm", "leftArm", "rightLeg", "leftLeg", "root"};
    static final int ROOT = 6;
    static final float BLEND = 0.2f;
    private static final float RAD = (float) (Math.PI / 180);
    /** point d'attache de chaque partie du corps dans le modèle du joueur (inchangé depuis la 1.8) */
    private static final float[][] REST = {{0f, 0f, 0f}, {0f, 0f, 0f}, {-5f, 2f, 0f}, {5f, 2f, 0f}, {-1.9f, 12f, 0f}, {1.9f, 12f, 0f}};
    /** une émote en boucle est confirmée à l'API avant d'y expirer (120 s) */
    private static final float ANNOUNCE = 90f;

    static final class Key {
        float t;
        /** passage linéaire vers l'image suivante (animations échantillonnées) */
        boolean linear;
        final float[] rot = new float[3];
        final float[] pos = new float[3];
    }

    public static final class Emote {
        public String id;
        public String name;
        float duration;
        boolean loop;
        /** instant représentatif (capture de l'auto-test) */
        float thumb;
        final Key[][] tracks = new Key[PARTS.length][];
    }

    /** Lecture en cours chez un joueur. */
    private static final class Play {
        final Emote emote;
        final long start = System.nanoTime();
        float fadeFrom = -1f;
        double x, y, z;

        Play(Emote emote) {
            this.emote = emote;
        }

        float elapsed() {
            return (System.nanoTime() - start) / 1.0e9f;
        }

        void fade() {
            if (fadeFrom < 0) fadeFrom = elapsed();
        }

        boolean over() {
            float t = elapsed();
            return (fadeFrom >= 0 && t >= fadeFrom + BLEND) || (!emote.loop && t >= emote.duration);
        }
    }

    /** Posture à un instant donné, appliquée pendant le rendu d'un joueur. */
    public static final class Posture {
        private float weight;
        private final boolean[] has = new boolean[PARTS.length];
        private final float[][] rot = new float[PARTS.length][3];
        private final float[][] pos = new float[PARTS.length][3];

        /** Remplace l'animation du jeu pour les parties animées : tête, torse, bras droit, bras gauche, jambe droite, jambe gauche. */
        public void apply(Object... parts) {
            modelHits++;
            for (int i = 0; i < parts.length; i++) {
                if (!has[i]) continue;
                // position de repos : celle du modèle quand la version du jeu la donne
                float[] rest = Platform.rest(parts[i]);
                if (rest == null) rest = REST[i];
                Platform.pose(parts[i], weight, rot[i][0] * RAD, rot[i][1] * RAD, rot[i][2] * RAD, rest[0] + pos[i][0], rest[1] + pos[i][1], rest[2] + pos[i][2]);
            }
        }

        /**
         * Déplace et tourne tout le joueur autour de ses pieds. Ici l'axe y monte (le modèle est ensuite retourné par
         * scale(-1, -1, 1)) : x et y changent de signe, les rotations X et Y aussi.
         */
        public void applyRoot(Object pose) {
            if (!has[ROOT]) return;
            rootHits++;
            float w = weight * RAD;
            float[] r = rot[ROOT];
            float[] p = pos[ROOT];
            Platform.translate(pose, -p[0] * weight / 16f, -p[1] * weight / 16f, p[2] * weight / 16f);
            Platform.rotate(pose, -r[0] * w, -r[1] * w, r[2] * w);
        }

        /** Le torse est animé par l'émote : la cape suit son mouvement. */
        public boolean body() {
            return has[1];
        }
    }

    private static List<Emote> list = Collections.emptyList();
    private static int key = 66;
    private static boolean camera = true;
    private static String title = "Émotes";
    private static List<String> hint = Collections.emptyList();
    private static int configGeneration = -1;
    private static boolean warned;

    // lecture en cours (fil principal du client)
    private static Play playing;
    private static float announcedAt;
    private static float healthAtStart;
    /** vue à rétablir après l'émote (voir Platform.camera), ou -1 */
    private static int cameraBefore = -1;
    private static boolean wheelRequested;
    private static boolean keyHeld;

    // autres joueurs
    private static final Map<UUID, Play> remote = new HashMap<>();
    private static final Map<UUID, Long> seen = new HashMap<>();
    private static volatile Map<UUID, Others.Event> received;
    private static volatile Map<String, Emote> catalog;
    private static volatile String catalogFile;

    /** Compteurs lus par l'auto-test : les crochets de rendu ont bien été appelés. */
    static int modelHits;
    static int rootHits;

    private Emotes() {
    }

    // ------------------------------------------------------------------ configuration

    private static void refresh() {
        int gen = Config.generation();
        if (gen == configGeneration) return;
        configGeneration = gen;
        List<Emote> out = new ArrayList<>();
        int k = 66;
        boolean cam = true;
        String ti = "Émotes";
        List<String> hi = new ArrayList<>();
        try {
            JsonObject cfg = Config.get();
            if (cfg.has("emotes") && cfg.get("emotes").isJsonObject()) {
                JsonObject e = cfg.getAsJsonObject("emotes");
                if (e.has("key")) k = e.get("key").getAsInt();
                if (e.has("camera")) cam = e.get("camera").getAsBoolean();
                if (e.has("title")) ti = e.get("title").getAsString();
                if (e.has("hint")) {
                    // une ligne par élément (ou un texte simple)
                    JsonElement h = e.get("hint");
                    if (h.isJsonArray()) for (JsonElement line : h.getAsJsonArray()) hi.add(line.getAsString());
                    else hi.add(h.getAsString());
                }
                if (e.has("list")) for (JsonElement el : e.getAsJsonArray("list")) out.add(parse(el.getAsJsonObject()));
            }
        } catch (Throwable t) {
            out.clear();
            if (!warned) LithavoCompanion.LOG.warn("[Lithavo] émotes ignorées", t);
            warned = true;
        }
        list = Collections.unmodifiableList(out);
        key = k;
        camera = cam;
        title = ti;
        hint = Collections.unmodifiableList(hi);
        if (!out.isEmpty()) LithavoCompanion.LOG.info("[Lithavo] émotes chargées : {} (touche {})", out.size(), (char) k);
        if (playing != null && out.stream().noneMatch(x -> x.id.equals(playing.emote.id))) stop();
    }

    private static Emote parse(JsonObject o) {
        Emote e = new Emote();
        e.id = o.get("id").getAsString();
        e.name = o.has("name") ? o.get("name").getAsString() : e.id;
        e.duration = Math.max(0.05f, o.get("duration").getAsFloat());
        e.loop = o.has("loop") && o.get("loop").getAsBoolean();
        e.thumb = o.has("thumb") ? o.get("thumb").getAsFloat() : e.duration / 2f;
        JsonObject tracks = o.getAsJsonObject("tracks");
        for (int i = 0; i < PARTS.length; i++) {
            if (!tracks.has(PARTS[i])) continue;
            JsonArray a = tracks.getAsJsonArray(PARTS[i]);
            if (a.size() == 0) continue;
            Key[] keys = new Key[a.size()];
            for (int j = 0; j < keys.length; j++) {
                JsonObject ko = a.get(j).getAsJsonObject();
                Key kk = new Key();
                kk.t = ko.get("t").getAsFloat();
                vec(ko, "rot", kk.rot);
                vec(ko, "pos", kk.pos);
                kk.linear = ko.has("lin");
                keys[j] = kk;
            }
            e.tracks[i] = keys;
        }
        return e;
    }

    private static void vec(JsonObject o, String name, float[] out) {
        if (!o.has(name)) return;
        JsonArray a = o.getAsJsonArray(name);
        for (int i = 0; i < 3 && i < a.size(); i++) out[i] = a.get(i).getAsFloat();
    }

    public static List<Emote> list() {
        refresh();
        return list;
    }

    /** Lettre de la touche choisie (code ASCII de la majuscule). */
    public static int key() {
        refresh();
        return key;
    }

    public static String title() {
        return title;
    }

    /** Lignes d'aide affichées au-dessus de la roue. */
    public static List<String> hint() {
        return hint;
    }

    public static Emote playing() {
        return playing == null ? null : playing.emote;
    }

    /** La touche de la roue est encore enfoncée (d'après les événements clavier reçus par le jeu). */
    static boolean keyHeld() {
        return keyHeld;
    }

    // ------------------------------------------------------------------ déclenchement

    /** Appui (ou relâchement) de la touche de la roue, avant le traitement du jeu : elle s'ouvre au tick suivant, hors menus. */
    public static void onKey(boolean down, boolean first, boolean modified) {
        keyHeld = down;
        if (!first || modified) return;
        if (Platform.screenOpen() || Platform.me() == null) return;
        if (!list.isEmpty()) wheelRequested = true;
    }

    public static void play(Emote e) {
        Object p = Platform.me();
        if (p == null || e == null || Platform.cannotEmote(p)) return;
        playing = new Play(e);
        healthAtStart = Platform.health(p);
        if (camera && cameraBefore < 0 && Platform.camera() == Platform.FIRST_PERSON) {
            cameraBefore = Platform.FIRST_PERSON;
            Platform.camera(Platform.FRONT);
        }
        announcedAt = 0f;
        if (Others.sharing()) Ask.emote(e.id, e.loop);
        LithavoCompanion.LOG.info("[Lithavo] émote : {}", e.id);
    }

    public static void stop() {
        if (playing != null) {
            LithavoCompanion.LOG.info("[Lithavo] émote terminée : {}", playing.emote.id);
            // une émote simple se termine d'elle-même chez les autres
            if (playing.emote.loop && Others.sharing()) Ask.emote("", false);
        }
        playing = null;
        if (cameraBefore >= 0) {
            if (Platform.camera() == Platform.FRONT) Platform.camera(cameraBefore);
            cameraBefore = -1;
        }
    }

    /** Le joueur reprend la main : déplacement, saut, accroupissement, attaque, utilisation, dégâts. */
    private static boolean interrupted(Object p) {
        return Platform.controls() || Platform.health(p) < healthAtStart || Platform.cannotEmote(p);
    }

    /** Fin de chaque tick du client. */
    static void tick() {
        refresh();
        tickOthers();
        if (wheelRequested) {
            wheelRequested = false;
            if (!Platform.screenOpen() && Platform.me() != null && !list.isEmpty()) Platform.openWheel(list);
        }
        if (playing == null) return;
        Object p = Platform.me();
        if (p == null || !Platform.inWorld()) {
            stop();
            return;
        }
        if (playing.fadeFrom < 0 && !Platform.screenOpen() && interrupted(p)) playing.fade();
        if (playing.emote.loop && playing.elapsed() - announcedAt > ANNOUNCE) {
            announcedAt = playing.elapsed();
            if (Others.sharing()) Ask.emote(playing.emote.id, true);
        }
        if (playing.over()) stop();
    }

    // ------------------------------------------------------------------ autres joueurs

    /** Lit une fois les émotes du catalogue (fichier écrit par le launcher). */
    static void loadCatalog() {
        String file = Others.emoteCatalog();
        if (file == null || file.equals(catalogFile)) return;
        catalogFile = file;
        Ask.WORKER.execute(() -> {
            try {
                Map<String, Emote> all = new HashMap<>();
                for (JsonElement e : Io.json(Io.text(Paths.get(file))).getAsJsonObject().getAsJsonArray("list")) {
                    Emote x = parse(e.getAsJsonObject());
                    all.put(x.id, x);
                }
                catalog = all;
                // le fichier des émotes a pu être lu avant la fin de ce chargement
                Others.refresh();
            } catch (Throwable t) {
                LithavoCompanion.LOG.warn("[Lithavo] catalogue des émotes illisible", t);
            }
        });
    }

    /** Émotes annoncées par les joueurs présents ; appelé hors du fil du jeu. */
    static void receive(Map<UUID, Others.Event> events) {
        received = events;
    }

    static String playingOf(UUID id) {
        Play p = remote.get(id);
        return p == null ? null : p.emote.id;
    }

    private static void tickOthers() {
        Map<UUID, Others.Event> events = received;
        Map<String, Emote> all = catalog;
        if (!Platform.inWorld() || !Others.enabled()) {
            remote.clear();
            seen.clear();
            received = null;
            return;
        }
        if (events != null && all != null) {
            received = null;
            // une émote en boucle qui n'est plus annoncée est terminée
            for (Map.Entry<UUID, Play> e : remote.entrySet()) if (e.getValue().emote.loop && !events.containsKey(e.getKey())) e.getValue().fade();
            for (Map.Entry<UUID, Others.Event> e : events.entrySet()) start(e.getKey(), e.getValue(), all);
        }
        if (remote.isEmpty()) return;
        remote.entrySet().removeIf(e -> {
            Play play = e.getValue();
            Object p = playerOf(e.getKey());
            if (p == null || play.over()) return true;
            double[] at = Platform.position(p);
            double dx = at[0] - play.x;
            double dy = at[1] - play.y;
            double dz = at[2] - play.z;
            // comme chez lui : bouger, frapper, s'accroupir ou être blessé interrompt l'émote
            if (dx * dx + dy * dy + dz * dz > 0.01 || Platform.acting(p) || Platform.cannotEmote(p)) play.fade();
            return false;
        });
    }

    static Object playerOf(UUID id) {
        for (Object p : Platform.players()) if (id.equals(Platform.uuid(p))) return p;
        return null;
    }

    private static void start(UUID id, Others.Event ev, Map<String, Emote> all) {
        Long last = seen.put(id, ev.at);
        if (Objects.equals(last, ev.at)) return;
        Emote e = all.get(ev.emote);
        Object p = playerOf(id);
        // trop ancienne (fichier relu à l'arrivée sur un serveur) ou inconnue de cette version
        if (e == null || p == null || Looks.isSelf(p) || ev.age > (e.loop ? 120_000 : 8_000) || Platform.cannotEmote(p)) return;
        Play now = remote.get(id);
        if (now != null && e.loop && now.emote == e && now.fadeFrom < 0) return;
        Play play = new Play(e);
        double[] at = Platform.position(p);
        play.x = at[0];
        play.y = at[1];
        play.z = at[2];
        remote.put(id, play);
    }

    /** Arrêt progressif demandé par l'auto-test (même effet qu'un déplacement). */
    static void interruptForTest() {
        if (playing != null) playing.fade();
    }

    // ------------------------------------------------------------------ calcul de la posture (identique au launcher)

    private static float smooth(float u) {
        return u * u * (3f - 2f * u);
    }

    private static float wrap(float a) {
        return ((((a + 180f) % 360f) + 360f) % 360f) - 180f;
    }

    private static void sample(Key[] keys, float t, boolean rotation, float[] out) {
        Key first = keys[0];
        Key last = keys[keys.length - 1];
        if (t <= first.t || keys.length == 1) {
            System.arraycopy(rotation ? first.rot : first.pos, 0, out, 0, 3);
            return;
        }
        if (t >= last.t) {
            System.arraycopy(rotation ? last.rot : last.pos, 0, out, 0, 3);
            return;
        }
        int i = 0;
        while (i < keys.length - 2 && t >= keys[i + 1].t) i++;
        Key a = keys[i];
        Key b = keys[i + 1];
        float v = (t - a.t) / (b.t - a.t);
        float u = a.linear ? v : smooth(v);
        float[] va = rotation ? a.rot : a.pos;
        float[] vb = rotation ? b.rot : b.pos;
        for (int c = 0; c < 3; c++) out[c] = va[c] + (vb[c] - va[c]) * u;
    }

    /** Posture de ce joueur en ce moment, ou null s'il ne joue aucune émote visible. */
    public static Posture posture(Object player) {
        if (playing == null && remote.isEmpty()) return null;
        if (player == null || Platform.invisible(player)) return null;
        Play play = Looks.isSelf(player) ? playing : Looks.inRange(player) ? remote.get(Platform.uuid(player)) : null;
        if (play == null) return null;
        try {
            Emote e = play.emote;
            float el = play.elapsed();
            float t = e.loop ? el % e.duration : Math.min(el, e.duration);
            float wIn = Io.clamp(el / BLEND, 0f, 1f);
            float wOut = e.loop ? 1f : Io.clamp((e.duration - el) / BLEND, 0f, 1f);
            float wFade = play.fadeFrom < 0 ? 1f : Io.clamp(1f - (el - play.fadeFrom) / BLEND, 0f, 1f);
            Posture o = new Posture();
            o.weight = Math.min(Math.min(wIn, wOut), wFade);
            if (o.weight <= 0f) return null;
            for (int i = 0; i < PARTS.length; i++) {
                Key[] keys = e.tracks[i];
                o.has[i] = keys != null;
                if (keys == null) continue;
                sample(keys, t, true, o.rot[i]);
                for (int c = 0; c < 3; c++) o.rot[i][c] = wrap(o.rot[i][c]);
                sample(keys, t, false, o.pos[i]);
            }
            return o;
        } catch (Throwable ex) {
            if (!warned) LithavoCompanion.LOG.warn("[Lithavo] émote interrompue", ex);
            warned = true;
            return null;
        }
    }
}
