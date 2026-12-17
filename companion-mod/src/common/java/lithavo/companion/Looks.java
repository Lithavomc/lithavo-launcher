package lithavo.companion;

import com.google.gson.JsonObject;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Tenue de chaque joueur affiché : celle du joueur local vient de la configuration écrite par le launcher, celle des
 * autres joueurs Lithavo de l'API (une ligne de noms et de couleurs), que le launcher dessine à la demande du jeu.
 */
public final class Looks {
    /** au-delà, les tenues et les émotes des autres ne sont plus dessinées (en blocs) */
    static final double RANGE = 64;
    private static final int MAX = 128;
    private static final Look NONE = new Look();

    private static Look local;
    private static int generation = -1;
    private static boolean warned;

    private static final class Entry {
        volatile Look look;
        volatile boolean loading;
        long asked;
    }

    /** Tenues des autres, par description (deux joueurs habillés pareil partagent la même). */
    private static final Map<String, Entry> others = new ConcurrentHashMap<>();

    private Looks() {
    }

    static boolean isSelf(Object player) {
        Object me = Platform.me();
        return me != null && (player == me || Platform.uuid(player).equals(Platform.uuid(me)));
    }

    static boolean inRange(Object player) {
        Object me = Platform.me();
        if (me == null) return false;
        double[] a = Platform.position(me);
        double[] b = Platform.position(player);
        double dx = a[0] - b[0];
        double dy = a[1] - b[1];
        double dz = a[2] - b[2];
        return dx * dx + dy * dy + dz * dz <= RANGE * RANGE;
    }

    /** Tenue à dessiner sur ce joueur, ou null. Un joueur invisible ne montre jamais rien. */
    public static Look of(Object player) {
        if (player == null || Platform.invisible(player)) return null;
        if (isSelf(player)) return local();
        if (!Others.enabled() || !inRange(player)) return null;
        String spec = BadgeClient.look(Platform.uuid(player));
        Entry e = spec == null ? null : others.get(spec);
        return e == null || e.look == null || e.look == NONE ? null : e.look;
    }

    /** Relue quand le launcher réécrit la configuration. */
    private static Look local() {
        int gen = Config.generation();
        if (gen != generation) {
            generation = gen;
            local = null;
            try {
                JsonObject cfg = Config.get();
                if (cfg.has("cosmetics") && cfg.get("cosmetics").isJsonObject()) local = Look.parse(cfg.getAsJsonObject("cosmetics"));
                if (local != null) LithavoCompanion.LOG.info("[Lithavo] cosmétiques chargés : {} élément(s){}", local.groups.size(), local.cape != null ? " et une cape" : "");
            } catch (Throwable t) {
                if (!warned) LithavoCompanion.LOG.warn("[Lithavo] cosmétiques ignorés", t);
                warned = true;
            }
        }
        return local;
    }

    /** Deux fois par seconde : demande au launcher les tenues manquantes des joueurs proches, et lit ses réponses. */
    static void tick() {
        if (!Others.enabled() || !Platform.inWorld()) return;
        String dir = Others.looksDir();
        if (dir == null) return;
        long now = System.currentTimeMillis();
        for (Object p : Platform.players()) {
            if (isSelf(p) || !inRange(p)) continue;
            UUID id = Platform.uuid(p);
            String spec = BadgeClient.look(id);
            if (spec == null || spec.isEmpty()) continue;
            Entry e = others.get(spec);
            if (e == null) {
                if (others.size() >= MAX) others.keySet().removeIf(s -> !BadgeClient.looksKnown().contains(s));
                if (others.size() >= MAX) continue;
                others.put(spec, e = new Entry());
            }
            if (e.look != null || e.loading) continue;
            if (now - e.asked > 15_000) {
                e.asked = now;
                Ask.look(spec);
            }
            Entry entry = e;
            entry.loading = true;
            Ask.WORKER.execute(() -> read(Paths.get(dir, name(spec)), entry));
        }
    }

    private static String name(String spec) {
        return Io.digest("SHA-1", spec) + ".json";
    }

    private static void read(Path file, Entry e) {
        try {
            if (!Files.exists(file)) return;
            Look look = Look.parse(Io.json(Io.text(file)).getAsJsonObject());
            e.look = look.isEmpty() ? NONE : look;
        } catch (Throwable t) {
            e.look = NONE;
            if (!warned) LithavoCompanion.LOG.warn("[Lithavo] tenue d'un autre joueur ignorée", t);
            warned = true;
        } finally {
            e.loading = false;
        }
    }
}
