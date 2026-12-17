package lithavo.companion;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;

/**
 * Messages du jeu au launcher, par un petit fichier que celui-ci surveille : tenues d'autres joueurs à dessiner, et
 * émote lancée par le joueur (le launcher la transmet à l'API, dont il garde seul l'accès). Launcher fermé : sans effet.
 */
final class Ask {
    static final Executor WORKER = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "Lithavo");
        t.setDaemon(true);
        return t;
    });
    private static final Set<String> looks = new LinkedHashSet<>();
    private static String emote = "";
    private static boolean loop;
    private static int n;
    private static boolean warned;

    private Ask() {
    }

    static synchronized void look(String spec) {
        looks.add(spec);
        while (looks.size() > 100) looks.remove(looks.iterator().next());
        write();
    }

    /** Identifiant vide : fin d'une émote en boucle. */
    static synchronized void emote(String id, boolean looped) {
        emote = id;
        loop = looped;
        n++;
        write();
    }

    private static void write() {
        String file = Others.askFile();
        if (file == null) return;
        JsonObject o = new JsonObject();
        JsonArray list = new JsonArray();
        for (String s : looks) list.add(new JsonPrimitive(s));
        o.add("looks", list);
        if (n > 0) {
            JsonObject e = new JsonObject();
            e.addProperty("n", n);
            e.addProperty("id", emote);
            e.addProperty("loop", loop);
            o.add("emote", e);
        }
        String text = o.toString();
        WORKER.execute(() -> save(Paths.get(file), text));
    }

    private static void save(Path file, String text) {
        for (int i = 0; ; i++) {
            try {
                Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
                Files.write(tmp, text.getBytes(StandardCharsets.UTF_8));
                Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
                return;
            } catch (Exception e) {
                // le launcher est peut-être en train de lire le fichier
                if (i < 3) {
                    try {
                        Thread.sleep(40);
                    } catch (InterruptedException x) {
                        return;
                    }
                    continue;
                }
                if (!warned) LithavoCompanion.LOG.warn("[Lithavo] message au launcher impossible : {}", e.toString());
                warned = true;
                return;
            }
        }
    }
}
