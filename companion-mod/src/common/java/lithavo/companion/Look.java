package lithavo.companion;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Objets portés par un joueur, décrits par le launcher : des groupes de boîtes texturées attachés à la tête ou au
 * torse, avec de petites animations (oscillation, rotation, battement), et une cape. Les textures sont des PNG dessinés
 * par le launcher, lus dans son pack de ressources « lithavo_look » (voir BadgePack).
 */
public final class Look {
    private static final float TWO_PI = (float) (Math.PI * 2);
    private static final float RAD = (float) (Math.PI / 180);

    private static float sin(float a) {
        return (float) Math.sin(a);
    }

    public static final class Group {
        String id;
        public boolean head;
        public String texture;
        private Object textureId;
        float px, py, pz, rx, ry, rz;
        float bobAmp, bobPeriod, bobPhase, spinPeriod, flapAmp, flapPeriod, swayAmp, swayPeriod, swayPhase;
        boolean swayX;
        float scale = 1f;
        int flapDir = 1;
        public boolean glow;
        String hideWith = "";
        /** hauteur atteinte au-dessus du cou, en pixels du modèle (groupes de la tête) */
        float top;
        /** boîtes : u, v, x, y, z, largeur, hauteur, profondeur, épaississement */
        final List<float[]> boxes = new ArrayList<>();
        int textureWidth, textureHeight;
        private Object part;

        /** Modèle du jeu, construit au premier affichage. */
        public Object part() {
            if (part == null) part = Platform.mesh(boxes, textureWidth, textureHeight);
            return part;
        }

        /** Identifiant de texture du jeu (son type dépend de la version). */
        public Object textureId() {
            if (textureId == null) textureId = Platform.id(texture);
            return textureId;
        }

        /** Hauteur (axe y du modèle) d'un point du groupe au repos : échelle, puis rotations X, Y et Z. */
        float height(float x, float y, float z) {
            x *= scale;
            y *= scale;
            z *= scale;
            float cx = (float) Math.cos(rx * RAD), sx = sin(rx * RAD);
            float cy = (float) Math.cos(ry * RAD), sy = sin(ry * RAD);
            float y1 = y * cx - z * sx;
            float z1 = y * sx + z * cx;
            float x2 = x * cy + z1 * sy;
            return x2 * sin(rz * RAD) + y1 * (float) Math.cos(rz * RAD);
        }

        /** Masqué par un casque ou par des élytres, selon l'objet. */
        public boolean hidden(boolean helmet, boolean elytra) {
            return ("helmet".equals(hideWith) && helmet) || ("chest".equals(hideWith) && elytra);
        }

        /** Place le groupe dans le repère de la partie du corps suivie ; `ticks` : âge du joueur, en ticks. */
        public void place(Object pose, float ticks) {
            float t = ticks / 20f;
            float bob = bobPeriod > 0 ? sin((t / bobPeriod + bobPhase) * TWO_PI) * bobAmp : 0f;
            float flap = flapPeriod > 0 ? sin(t / flapPeriod * TWO_PI) * flapAmp * flapDir : 0f;
            Platform.translate(pose, px / 16f, (py + bob) / 16f, pz / 16f);
            // période négative : rotation dans l'autre sens
            if (spinPeriod != 0) Platform.rotate(pose, 0f, (t / spinPeriod % 1f) * TWO_PI, 0f);
            Platform.rotate(pose, rx * RAD, (ry + flap) * RAD, rz * RAD);
            if (swayPeriod > 0) {
                float sway = sin((t / swayPeriod + swayPhase) * TWO_PI) * swayAmp * RAD;
                Platform.rotate(pose, swayX ? sway : 0f, 0f, swayX ? 0f : sway);
            }
            if (scale != 1f) Platform.scale(pose, scale);
        }
    }

    public final List<Group> groups = new ArrayList<>();
    /** texture de la cape, ou null */
    public String cape;
    private Object capeId;
    /** compteur lu par l'auto-test : objets dessinés */
    public static int drawn;

    public Object capeId() {
        if (capeId == null) capeId = Platform.id(cape);
        return capeId;
    }

    /**
     * De combien remonter le pseudo (en blocs) pour qu'un chapeau ou une auréole ne passe pas devant : 0 si rien ne
     * dépasse. Le joueur est dessiné à 15/16 de sa taille, son cou est à 24 pixels ; le pseudo commence à 2,05 blocs.
     */
    public float nameLift(boolean helmet) {
        float top = 0;
        for (Group g : groups) if (g.head && !g.hidden(helmet, false)) top = Math.max(top, g.top);
        return Math.max(0f, Math.min(1.5f, (24f + top) * 0.9375f / 16f - 2.02f));
    }

    public boolean isEmpty() {
        return groups.isEmpty() && cape == null;
    }

    private static float f(JsonArray a, int i) {
        return a != null && a.size() > i ? a.get(i).getAsFloat() : 0f;
    }

    /** Décalage d'une animation dans son cycle (0 à 1). */
    private static float phase(JsonObject anim) {
        return anim.has("phase") ? anim.get("phase").getAsFloat() : 0f;
    }

    public static Look parse(JsonObject c) {
        Look look = new Look();
        Map<String, String> textures = new HashMap<>();
        Map<String, int[]> sizes = new HashMap<>();
        if (c.has("textures")) {
            for (Map.Entry<String, JsonElement> e : c.getAsJsonObject("textures").entrySet()) {
                JsonObject t = e.getValue().getAsJsonObject();
                textures.put(e.getKey(), t.get("id").getAsString());
                sizes.put(e.getKey(), new int[] {t.get("w").getAsInt(), t.get("h").getAsInt()});
            }
        }
        look.cape = textures.get("cape");
        if (!c.has("groups")) return look;
        for (JsonElement ge : c.getAsJsonArray("groups")) {
            JsonObject g = ge.getAsJsonObject();
            String tex = g.get("texture").getAsString();
            if (!textures.containsKey(tex)) continue;
            Group out = new Group();
            out.id = g.get("id").getAsString();
            out.head = "head".equals(g.get("attach").getAsString());
            out.texture = textures.get(tex);
            JsonArray p = g.getAsJsonArray("pivot");
            out.px = f(p, 0);
            out.py = f(p, 1);
            out.pz = f(p, 2);
            if (g.has("rotation")) {
                JsonArray r = g.getAsJsonArray("rotation");
                out.rx = f(r, 0);
                out.ry = f(r, 1);
                out.rz = f(r, 2);
            }
            if (g.has("anim")) {
                JsonObject a = g.getAsJsonObject("anim");
                if (a.has("bob")) {
                    out.bobAmp = a.getAsJsonObject("bob").get("amp").getAsFloat();
                    out.bobPeriod = a.getAsJsonObject("bob").get("period").getAsFloat();
                    out.bobPhase = phase(a.getAsJsonObject("bob"));
                }
                if (a.has("spin")) out.spinPeriod = a.getAsJsonObject("spin").get("period").getAsFloat();
                if (a.has("sway")) {
                    JsonObject sw = a.getAsJsonObject("sway");
                    out.swayX = "x".equals(sw.get("axis").getAsString());
                    out.swayAmp = sw.get("amp").getAsFloat();
                    out.swayPeriod = sw.get("period").getAsFloat();
                    out.swayPhase = phase(sw);
                }
                if (a.has("flap")) {
                    JsonObject fl = a.getAsJsonObject("flap");
                    out.flapAmp = fl.get("amp").getAsFloat();
                    out.flapPeriod = fl.get("period").getAsFloat();
                    out.flapDir = fl.get("dir").getAsInt();
                }
            }
            if (g.has("scale")) out.scale = g.get("scale").getAsFloat();
            out.glow = g.has("glow") && g.get("glow").getAsBoolean();
            if (g.has("hideWith")) out.hideWith = g.get("hideWith").getAsString();
            int[] size = sizes.get(tex);
            out.textureWidth = size[0];
            out.textureHeight = size[1];
            for (JsonElement be : g.getAsJsonArray("boxes")) {
                JsonObject box = be.getAsJsonObject();
                JsonArray uv = box.getAsJsonArray("uv");
                JsonArray from = box.getAsJsonArray("from");
                JsonArray sz = box.getAsJsonArray("size");
                float inflate = box.has("inflate") ? box.get("inflate").getAsFloat() : 0f;
                out.boxes.add(new float[] {f(uv, 0), f(uv, 1), f(from, 0), f(from, 1), f(from, 2), f(sz, 0), f(sz, 1), f(sz, 2), inflate});
                for (int i = 0; i < 8; i++) {
                    float y = out.height(f(from, 0) + ((i & 1) == 0 ? 0 : f(sz, 0)), f(from, 1) + ((i & 2) == 0 ? 0 : f(sz, 1)), f(from, 2) + ((i & 4) == 0 ? 0 : f(sz, 2)));
                    out.top = Math.max(out.top, -(out.py + y) + Math.abs(out.bobAmp) + inflate);
                }
            }
            look.groups.add(out);
        }
        return look;
    }
}
