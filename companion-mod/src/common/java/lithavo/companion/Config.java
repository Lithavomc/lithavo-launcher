package lithavo.companion;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

/**
 * Configuration écrite par le launcher (chemin donné par -Dlithavo.companion=…). Relue automatiquement quand
 * le fichier change : les cosmétiques modifiés dans le launcher s'appliquent sans relancer le jeu.
 */
public final class Config {
    private static final Path PATH;

    static {
        String p = System.getProperty("lithavo.companion");
        PATH = p == null || p.isEmpty() ? null : Paths.get(p);
    }

    private static JsonObject json = new JsonObject();
    private static long mtime = Long.MIN_VALUE;
    private static long lastCheck;
    private static int generation;

    private Config() {
    }

    public static synchronized JsonObject get() {
        long now = System.currentTimeMillis();
        if (now - lastCheck >= 1500 || mtime == Long.MIN_VALUE) {
            lastCheck = now;
            reloadIfChanged();
        }
        return json;
    }

    /** Incrémenté à chaque nouvelle lecture du fichier. */
    public static synchronized int generation() {
        get();
        return generation;
    }

    private static void reloadIfChanged() {
        if (PATH == null) {
            if (mtime == Long.MIN_VALUE) mtime = 0;
            return;
        }
        try {
            long m = Files.getLastModifiedTime(PATH).toMillis();
            if (m == mtime) return;
            JsonElement e = Io.json(Io.text(PATH));
            json = e.isJsonObject() ? e.getAsJsonObject() : new JsonObject();
            mtime = m;
            generation++;
        } catch (Exception e) {
            if (mtime == Long.MIN_VALUE) LithavoCompanion.LOG.warn("[Lithavo] configuration illisible ({}) : {}", PATH, e.toString());
            mtime = 0;
        }
    }

    public static boolean layoutLithavo() {
        JsonObject j = get();
        return j.has("layout") && "lithavo".equals(j.get("layout").getAsString());
    }

    public static String describe() {
        return PATH == null ? "sans configuration" : PATH.toString();
    }
}
