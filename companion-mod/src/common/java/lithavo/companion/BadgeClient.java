package lithavo.companion;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonPrimitive;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

/**
 * Qui joue avec Lithavo, parmi les joueurs du serveur : demandé à l'API Lithavo (adresse fournie par le launcher).
 * Seuls les cinq premiers caractères des UUID sont envoyés : l'API répond pour tous les comptes qui commencent
 * ainsi, sans savoir lesquels sont sur le serveur. Aucune demande n'est faite quand le badge est désactivé, en
 * solo ou si aucune API n'est configurée ; toute panne laisse simplement les pseudos sans badge.
 * La même réponse apporte la tenue de ces joueurs (noms du catalogue et couleurs) et l'adresse du fichier des émotes.
 */
public final class BadgeClient {
    private static final int MIN_GAP = 10_000;
    private static final int ON_ERROR = 120_000;

    private static volatile Set<UUID> known = Collections.emptySet();
    private static Set<String> asked = Collections.emptySet();
    private static long nextAt;
    private static long lastAt;
    private static volatile boolean busy;
    private static volatile int every = 60_000;
    private static volatile boolean failed;
    private static volatile boolean warned;
    private static UUID self;
    private static volatile boolean off;
    private static volatile Map<UUID, String> looks = Collections.emptyMap();
    /** Rôle Lithavo des joueurs connus (a : administrateur, p : partenaire, b : bêta-testeur), pour leur badge. */
    private static volatile Map<UUID, Character> roles = Collections.emptyMap();
    /** Empreinte d'UUID utilisée dans le fichier des émotes → joueur présent sur ce serveur. */
    private static volatile Map<String, UUID> tags = Collections.emptyMap();
    private static volatile Set<UUID> here = Collections.emptySet();
    private static volatile Direct direct;

    /** Fichier des émotes : adresse complète et temps entre deux lectures (ms). */
    static final class Direct {
        final String url;
        final int every;

        Direct(String url, int every) {
            this.url = url;
            this.every = every;
        }
    }

    private BadgeClient() {
    }

    private static JsonObject config() {
        JsonObject j = Config.get();
        return j.has("badge") && j.get("badge").isJsonObject() ? j.getAsJsonObject("badge") : null;
    }

    static void disable() {
        off = true;
    }

    public static boolean enabled() {
        return !off && config() != null;
    }

    /** Ce joueur a-t-il droit au badge ? Le joueur local l'a toujours : il joue avec Lithavo. */
    public static boolean has(UUID id) {
        return id != null && enabled() && (id.equals(self) || known.contains(id));
    }

    /**
     * Caractère du badge de ce joueur dans la police lithavo_companion:badge : le logo Lithavo, ou celui de son rôle.
     * Le rôle du joueur local vient du launcher, celui des autres de l'API.
     */
    public static char glyph(UUID id) {
        char r = 0;
        if (id != null && id.equals(self)) {
            JsonObject c = config();
            String s = c != null && c.has("role") ? c.get("role").getAsString() : "";
            if (s.length() == 1) r = s.charAt(0);
        } else if (id != null) {
            Character c = roles.get(id);
            if (c != null) r = c;
        }
        return r == 'a' ? '\ue0c5' : r == 'p' ? '\ue0c6' : r == 'b' ? '\ue0c7' : '\ue0c4';
    }

    /** Place du badge de ce joueur dans l'image de la police (0 : logo, 1 : admin, 2 : partenaire, 3 : bêta-testeur). */
    public static int glyphIndex(UUID id) {
        return glyph(id) - '\ue0c4';
    }

    /** Tenue annoncée par ce joueur, ou null. */
    static String look(UUID id) {
        return looks.get(id);
    }

    static Collection<String> looksKnown() {
        return looks.values();
    }

    static UUID byTag(String tag) {
        return tags.get(tag);
    }

    static Direct direct() {
        return direct;
    }

    /** Un autre joueur Lithavo est-il sur ce serveur ? (sinon, inutile d'annoncer une émote) */
    static boolean anyone() {
        for (UUID id : known) if (here.contains(id) && !id.equals(self)) return true;
        return false;
    }

    private static String tag(UUID id) {
        return Io.digest("SHA-256", id.toString().replace("-", ""));
    }

    /** Adresse du fichier des émotes, à côté de l'API ; ce que l'API annonce ne peut pas désigner un autre site. */
    private static Direct direct(String api, JsonObject r) {
        if (!r.has("emotes") || !r.get("emotes").isJsonObject()) return null;
        JsonObject e = r.getAsJsonObject("emotes");
        String file = e.get("file").getAsString();
        if (!file.matches("[a-z0-9]+(?:[/._-][a-z0-9]+)*")) return null;
        String base = api.contains("?") ? api.substring(0, api.indexOf('?')) : api;
        return new Direct(base.substring(0, base.lastIndexOf('/') + 1) + file, Math.max(1000, Math.min(60_000, e.get("every").getAsInt())));
    }

    /** À appeler environ une fois par seconde, sur le fil du jeu. */
    public static void tick(UUID me, Collection<UUID> online) {
        self = me;
        JsonObject c = config();
        String api = c != null && c.has("api") ? c.get("api").getAsString() : "";
        if (api.isEmpty()) {
            if (!known.isEmpty()) known = Collections.emptySet();
            looks = Collections.emptyMap();
            direct = null;
            return;
        }
        here = new HashSet<>(online);
        Set<String> prefixes = new TreeSet<>();
        for (UUID id : online) {
            // version 4 : comptes Microsoft ; les autres UUID (serveurs hors ligne, personnages) n'existent pas chez Lithavo
            if (id == null || id.version() != 4 || id.equals(me)) continue;
            prefixes.add(id.toString().substring(0, 5));
            if (prefixes.size() >= 300) break;
        }
        if (prefixes.isEmpty()) {
            asked = Collections.emptySet();
            return;
        }
        long now = System.currentTimeMillis();
        boolean news = !asked.containsAll(prefixes);
        if (busy || now - lastAt < MIN_GAP || (now < nextAt && (!news || failed))) return;
        asked = prefixes;
        lastAt = now;
        nextAt = now + every;
        busy = true;
        boolean others = Others.enabled();
        Thread t = new Thread(() -> ask(api, prefixes, others), "Lithavo badge");
        t.setDaemon(true);
        t.start();
    }

    private static void ask(String api, Set<String> prefixes, boolean others) {
        try {
            JsonArray list = new JsonArray();
            for (String p : prefixes) list.add(new JsonPrimitive(p));
            JsonObject body = new JsonObject();
            body.add("prefixes", list);
            if (others) body.addProperty("looks", 1);
            HttpURLConnection h = (HttpURLConnection) URI.create(api + (api.contains("?") ? "&" : "?") + "a=who").toURL().openConnection();
            h.setConnectTimeout(6000);
            h.setReadTimeout(8000);
            h.setRequestMethod("POST");
            h.setDoOutput(true);
            h.setRequestProperty("Content-Type", "application/json");
            h.setRequestProperty("User-Agent", "Lithavo-Companion");
            try (OutputStream out = h.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (h.getResponseCode() != 200) throw new IllegalStateException("réponse " + h.getResponseCode());
            JsonObject r;
            try (InputStream in = h.getInputStream()) {
                r = Io.json(Io.text(in, 1 << 18)).getAsJsonObject();
            }
            Set<UUID> found = new HashSet<>();
            Map<UUID, String> worn = new HashMap<>();
            Map<String, UUID> byTag = new HashMap<>();
            JsonObject l = others && r.has("looks") && r.get("looks").isJsonObject() ? r.getAsJsonObject("looks") : new JsonObject();
            JsonObject ro = r.has("roles") && r.get("roles").isJsonObject() ? r.getAsJsonObject("roles") : new JsonObject();
            Map<UUID, Character> byRole = new HashMap<>();
            for (JsonElement e : r.getAsJsonArray("players")) {
                String s = e.getAsString();
                if (s.length() != 32) continue;
                UUID id = UUID.fromString(s.substring(0, 8) + "-" + s.substring(8, 12) + "-" + s.substring(12, 16) + "-" + s.substring(16, 20) + "-" + s.substring(20));
                found.add(id);
                byTag.put(tag(id), id);
                if (l.has(s)) worn.put(id, l.get(s).getAsString());
                if (ro.has(s)) {
                    String v = ro.get(s).getAsString();
                    if (v.length() == 1 && "apb".indexOf(v.charAt(0)) >= 0) byRole.put(id, v.charAt(0));
                }
            }
            if (r.has("every")) every = Math.max(30, Math.min(600, r.get("every").getAsInt())) * 1000;
            looks = worn;
            roles = byRole;
            tags = byTag;
            direct = direct(api, r);
            known = found;
            Others.refresh();
            failed = false;
        } catch (Throwable t) {
            failed = true;
            nextAt = System.currentTimeMillis() + ON_ERROR;
            if (!warned) LithavoCompanion.LOG.info("[Lithavo] API du badge injoignable : {}", t.toString());
            warned = true;
        } finally {
            busy = false;
        }
    }
}
