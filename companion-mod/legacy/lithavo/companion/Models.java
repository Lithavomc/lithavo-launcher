package lithavo.companion;

import net.minecraft.client.model.ModelBase;
import net.minecraft.client.model.ModelBiped;
//#if MC >= 10800
import net.minecraft.client.model.ModelPlayer;
//#endif
import net.minecraft.entity.Entity;
import org.lwjgl.opengl.GL11;

import java.lang.reflect.Field;
import java.lang.reflect.Modifier;

/**
 * Modèles du joueur et de son armure qui savent prendre la posture d'une émote. Ils reprennent les parties du modèle
 * d'origine (les mêmes objets) : ce qui s'y attache continue de les suivre.
 */
final class Models {
    /** Posture du joueur en cours de rendu (voir Hooks), ou null. */
    static Emotes.Posture posture;
    /** le déplacement d'ensemble de l'émote est déjà appliqué à ce joueur */
    static boolean rooted;

//#if MC >= 10900
    private static final float FEET = 1.501f;
//#else
    private static final float FEET = 24f * 0.0625f + 0.0078125f;
//#endif

    private Models() {
    }

    /** Champ du jeu (nom SRG), dans cette classe ou une classe parente. */
    static Field field(Class<?> c, String name) throws NoSuchFieldException {
        for (Class<?> k = c; k != null; k = k.getSuperclass()) {
            for (Field f : k.getDeclaredFields()) {
                if (!f.getName().equals(name)) continue;
                f.setAccessible(true);
                return f;
            }
        }
        throw new NoSuchFieldException(c.getName() + "." + name);
    }

    private static void copy(ModelBase from, ModelBase to) throws IllegalAccessException {
        for (Class<?> k = from.getClass(); k != Object.class; k = k.getSuperclass()) {
            for (Field f : k.getDeclaredFields()) {
                if (Modifier.isStatic(f.getModifiers())) continue;
                f.setAccessible(true);
                f.set(to, f.get(from));
            }
        }
    }

    private static void apply(ModelBiped m) {
//#if MC >= 10800
        posture.apply(m.field_78116_c, m.field_78115_e, m.field_178723_h, m.field_178724_i, m.field_178721_j, m.field_178722_k); // tête, torse, bras et jambes
        ModelBase.func_178685_a(m.field_78116_c, m.field_178720_f); // copyModelAngles, bipedHeadwear
//#else
        posture.apply(m.field_78116_c, m.field_78115_e, m.field_78112_f, m.field_78113_g, m.field_78123_h, m.field_78124_i);
        copyAngles(m.field_78116_c, m.field_78114_d);
//#endif
    }

//#if MC < 10800
    private static void copyAngles(net.minecraft.client.model.ModelRenderer from, net.minecraft.client.model.ModelRenderer to) {
        to.field_78795_f = from.field_78795_f;
        to.field_78796_g = from.field_78796_g;
        to.field_78808_h = from.field_78808_h;
        to.field_78800_c = from.field_78800_c;
        to.field_78797_d = from.field_78797_d;
        to.field_78798_e = from.field_78798_e;
    }
//#endif

    /**
     * Déplacement d'ensemble de l'émote (saut, salto…). Le jeu a déjà retourné et réduit le repère du modèle : on revient
     * au repère du joueur, pieds à l'origine, le temps de l'appliquer. Les couches dessinées ensuite (armure, objets
     * tenus, cosmétiques) en profitent ; le jeu rétablit lui-même la matrice à la fin du joueur.
     */
    private static void root() {
        if (rooted) return;
        rooted = true;
        GL11.glTranslatef(0f, FEET, 0f);
        GL11.glScalef(-1 / 0.9375f, -1 / 0.9375f, 1 / 0.9375f);
        posture.applyRoot(null);
        GL11.glScalef(-0.9375f, -0.9375f, 0.9375f);
        GL11.glTranslatef(0f, -FEET, 0f);
    }

    /** Armure, et joueur en 1.7.10. */
    static final class Biped extends ModelBiped {
        private final boolean main;

        Biped(ModelBiped original, boolean main) throws IllegalAccessException {
            copy(original, this);
            this.main = main;
        }

        /** render */
        @Override
        public void func_78088_a(Entity e, float limbSwing, float limbSwingAmount, float age, float yaw, float pitch, float scale) {
            if (main && posture != null) root();
            super.func_78088_a(e, limbSwing, limbSwingAmount, age, yaw, pitch, scale);
        }

        /** setRotationAngles */
        @Override
        public void func_78087_a(float limbSwing, float limbSwingAmount, float age, float yaw, float pitch, float scale, Entity e) {
            super.func_78087_a(limbSwing, limbSwingAmount, age, yaw, pitch, scale, e);
            if (posture != null) apply(this);
        }
    }

//#if MC >= 10800
    static final class Player extends ModelPlayer {
        Player(ModelPlayer original) throws IllegalAccessException {
            super(0f, false);
            copy(original, this);
        }

        @Override
        public void func_78088_a(Entity e, float limbSwing, float limbSwingAmount, float age, float yaw, float pitch, float scale) {
            if (posture != null) root();
            super.func_78088_a(e, limbSwing, limbSwingAmount, age, yaw, pitch, scale);
        }

        @Override
        public void func_78087_a(float limbSwing, float limbSwingAmount, float age, float yaw, float pitch, float scale, Entity e) {
            super.func_78087_a(limbSwing, limbSwingAmount, age, yaw, pitch, scale, e);
            if (posture == null) return;
            apply(this);
            // deuxième couche de la skin
            func_178685_a(field_178722_k, field_178733_c);
            func_178685_a(field_178721_j, field_178731_d);
            func_178685_a(field_178724_i, field_178734_a);
            func_178685_a(field_178723_h, field_178732_b);
            func_178685_a(field_78115_e, field_178730_v);
        }
    }
//#endif
}
