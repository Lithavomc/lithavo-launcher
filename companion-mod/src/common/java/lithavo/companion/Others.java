package lithavo.companion;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Tenues et émotes des autres joueurs Lithavo. Les tenues arrivent avec le badge (BadgeClient). Les émotes sont lues dans
 * un petit fichier de l'API, toutes les deux ou trois secondes, uniquement quand un joueur Lithavo est à portée de vue.
 */
public final class Others {
    private static int ticks;
    private static boolean broken;
    private static long lastAt;
    private static volatile boolean busy;
    private static volatile long retryAt;
    private static volatile String etag;
    private static boolean warned;

    /** Émote annoncée par un joueur. */
    static final class Event {
        String emote;
        boolean loop;
        long at;
        /** âge à la réception, en millisecondes (horloge du serveur) */
        long age;
    }

    private Others() {
    }

    /** Nouvelle liste de joueurs : le fichier des émotes est relu en entier, même inchangé. */
    static void refresh() {
        etag = null;
    }

    private static JsonObject badge() {
        JsonObject j = Config.get();
        return j.has("badge") && j.get("badge").isJsonObject() ? j.getAsJsonObject("badge") : null;
    }

    private static JsonObject config() {
        JsonObject b = badge();
        return b != null && b.has("others") && b.get("others").isJsonObject() ? b.getAsJsonObject("others") : null;
    }

    /** Le joueur veut voir la tenue et les émotes des autres (réglage du launcher). */
    public static boolean enabled() {
        return !broken && BadgeClient.enabled() && config() != null;
    }

    /** Le joueur accepte de montrer les siennes, et quelqu'un peut les voir. */
    static boolean sharing() {
        JsonObject b = badge();
        return b != null && b.has("share") && b.get("share").getAsBoolean() && BadgeClient.anyone();
    }

    static String looksDir() {
        JsonObject c = config();
        return c != null && c.has("looks") ? c.get("looks").getAsString() : null;
    }

    static String emoteCatalog() {
        JsonObject c = config();
        return c != null && c.has("emotes") ? c.get("emotes").getAsString() : null;
    }

    static String askFile() {
        JsonObject b = badge();
        return b != null && b.has("ask") ? b.get("ask").getAsString() : null;
    }

    /** Fin de chaque tick du client. */
    static void tick() {
        if (broken || ++ticks % 10 != 0) return;
        try {
            if (!Platform.inWorld() || !enabled()) return;
            Looks.tick();
            BadgeClient.Direct d = BadgeClient.direct();
            long now = System.currentTimeMillis();
            if (d == null || busy || now - lastAt < d.every || now < retryAt) return;
            for (Object p : Platform.players()) {
                if (Looks.isSelf(p) || !BadgeClient.has(Platform.uuid(p)) || !Looks.inRange(p)) continue;
                lastAt = now;
                busy = true;
                Emotes.loadCatalog();
                Thread t = new Thread(() -> poll(d), "Lithavo émotes");
                t.setDaemon(true);
                t.start();
                return;
            }
        } catch (Throwable t) {
            broken = true;
            LithavoCompanion.LOG.warn("[Lithavo] tenues et émotes des autres joueurs désactivées", t);
        }
    }

    private static void poll(BadgeClient.Direct d) {
        try {
            HttpURLConnection h = (HttpURLConnection) URI.create(d.url).toURL().openConnection();
            h.setConnectTimeout(4000);
            h.setReadTimeout(5000);
            h.setUseCaches(false);
            h.setInstanceFollowRedirects(false);
            h.setRequestProperty("User-Agent", "Lithavo-Companion");
            if (etag != null) h.setRequestProperty("If-None-Match", etag);
            int code = h.getResponseCode();
            if (code == 404 || code == 304) {
                // 404 : personne n'a encore lancé d'émote sur ce serveur d'API
                if (h.getErrorStream() != null) Io.text(h.getErrorStream(), 1 << 16);
                return;
            }
            if (code != 200) throw new IllegalStateException("réponse " + code);
            JsonObject r;
            try (InputStream in = h.getInputStream()) {
                r = Io.json(Io.text(in, 1 << 17)).getAsJsonObject();
            }
            etag = h.getHeaderField("ETag");
            long now = h.getDate() > 0 ? h.getDate() : System.currentTimeMillis();
            Map<UUID, Event> events = new HashMap<>();
            for (JsonElement x : r.getAsJsonArray("emotes")) {
                JsonArray a = x.getAsJsonArray();
                UUID id = BadgeClient.byTag(a.get(0).getAsString());
                if (id == null) continue;
                Event e = new Event();
                e.emote = a.get(1).getAsString();
                e.loop = a.get(2).getAsInt() == 1;
                e.at = a.get(3).getAsLong();
                e.age = Math.max(0, now - e.at);
                events.put(id, e);
            }
            Emotes.receive(events);
        } catch (Throwable t) {
            retryAt = System.currentTimeMillis() + 30_000;
            if (!warned) LithavoCompanion.LOG.info("[Lithavo] émotes des autres joueurs indisponibles : {}", t.toString());
            warned = true;
        } finally {
            busy = false;
        }
    }
}
