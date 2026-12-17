package lithavo.companion;

import net.minecraft.client.model.ModelBiped;
//#if MC >= 10800
import net.minecraft.client.model.ModelPlayer;
//#endif
import net.minecraft.client.renderer.OpenGlHelper;
import net.minecraft.client.model.ModelRenderer;
import net.minecraft.entity.player.EntityPlayer;
//#if MC >= 10800
import net.minecraft.entity.player.EnumPlayerModelParts;
//#endif
//#if MC >= 10900
import net.minecraft.init.Items;
import net.minecraft.inventory.EntityEquipmentSlot;
//#endif
import net.minecraft.item.ItemStack;
import net.minecraft.util.ResourceLocation;
import org.lwjgl.opengl.GL11;

import java.lang.reflect.Field;

/** Dessin des cosmétiques attachés à la tête ou au torse, et de la cape, dans le repère du modèle du joueur. */
final class Cosmetics {
    private static final float PIXEL = 0.0625f;
    private static boolean warned;

    private Cosmetics() {
    }

    static boolean helmet(EntityPlayer p) {
//#if MC >= 10900
        ItemStack s = p.func_184582_a(EntityEquipmentSlot.HEAD); // getItemStackFromSlot
        return s != null && s.func_77973_b() != null && s.func_77973_b() != net.minecraft.item.Item.func_150898_a(net.minecraft.init.Blocks.field_150350_a); // air : 1.11 et plus
//#else
        return p.func_71124_b(4) != null; // getEquipmentInSlot
//#endif
    }

    static boolean elytra(EntityPlayer p) {
//#if MC >= 10900
        ItemStack s = p.func_184582_a(EntityEquipmentSlot.CHEST);
        return s != null && s.func_77973_b() == Items.field_185160_cR;
//#else
        return false;
//#endif
    }

    /** Dernières coordonnées de lumière envoyées (champs ajoutés par Forge). */
    private static float last(String name) {
        try {
            Field f = OpenGlHelper.class.getDeclaredField(name);
            return f.getFloat(null);
        } catch (ReflectiveOperationException e) {
            return 240f;
        }
    }

    private static void light(float x, float y) {
        OpenGlHelper.func_77475_a(OpenGlHelper.field_77476_b, x, y); // setLightmapTextureCoords
    }

    static void render(EntityPlayer p, ModelBiped model, float age, float partial) {
        try {
            Look look = Looks.of(p);
            if (look == null) return;
            boolean helmet = helmet(p), elytra = elytra(p), sneaking = p.func_70093_af();
            if (look.cape != null && !elytra) cape(p, model, partial, look);
            float x = last("lastBrightnessX"), y = last("lastBrightnessY");
            boolean cull = GL11.glIsEnabled(GL11.GL_CULL_FACE);
            for (Look.Group g : look.groups) {
                if (g.hidden(helmet, elytra)) continue;
                ResourceLocation texture = (ResourceLocation) g.textureId();
                if (!Textures.load(texture)) continue;
                GL11.glPushMatrix();
                try {
//#if MC >= 10800
                    if (sneaking) GL11.glTranslatef(0f, 0.2f, 0f);
//#endif
                    ModelRenderer part = g.head ? model.field_78116_c : model.field_78115_e;
                    part.func_78794_c(PIXEL); // postRender
                    g.place(null, age);
                    Textures.bind(texture);
                    if (g.glow) light(240f, 240f);
                    if (cull) GL11.glDisable(GL11.GL_CULL_FACE);
                    ((ModelRenderer) g.part()).func_78785_a(PIXEL);
                    Look.drawn++;
                } finally {
                    if (cull) GL11.glEnable(GL11.GL_CULL_FACE);
                    if (g.glow) light(x, y);
                    GL11.glPopMatrix();
                }
            }
        } catch (Throwable t) {
            if (!warned) LithavoCompanion.LOG.warn("[Lithavo] rendu des cosmétiques interrompu", t);
            warned = true;
        }
    }

    /** La cape Lithavo remplace à l'écran la cape officielle (retirée le temps du rendu, voir Hooks). */
    private static void cape(EntityPlayer p, ModelBiped model, float h, Look look) {
//#if MC >= 10800
        if (!p.func_175148_a(EnumPlayerModelParts.CAPE) || !(model instanceof ModelPlayer)) return; // isWearing
//#endif
        ResourceLocation texture = (ResourceLocation) look.capeId();
        if (!Textures.load(texture)) return;
        GL11.glPushMatrix();
        try {
            Textures.bind(texture);
            GL11.glColor4f(1f, 1f, 1f, 1f);
            if (Models.posture != null && Models.posture.body()) model.field_78115_e.func_78794_c(PIXEL);
            GL11.glTranslatef(0f, 0f, 0.125f);
            // même calcul que la cape du jeu : position de la cape (chasingPos), du joueur, marche et accroupissement
            double dx = lerp(h, p.field_71091_bM, p.field_71094_bP) - lerp(h, p.field_70169_q, p.field_70165_t);
            double dy = lerp(h, p.field_71096_bN, p.field_71095_bQ) - lerp(h, p.field_70167_r, p.field_70163_u);
            double dz = lerp(h, p.field_71097_bO, p.field_71085_bR) - lerp(h, p.field_70166_s, p.field_70161_v);
            double yaw = Math.toRadians(p.field_70760_ar + (p.field_70761_aq - p.field_70760_ar) * h);
            double sin = Math.sin(yaw), cos = -Math.cos(yaw);
            float lift = Io.clamp((float) dy * 10f, -6f, 32f);
            float back = Io.clamp((float) (dx * sin + dz * cos) * 100f, 0f, 150f);
            float side = Io.clamp((float) (dx * cos - dz * sin) * 100f, -20f, 20f);
            float bob = p.field_71107_bF + (p.field_71109_bG - p.field_71107_bF) * h;
            lift += (float) Math.sin((p.field_70141_P + (p.field_70140_Q - p.field_70141_P) * h) * 6f) * 32f * bob;
            if (p.func_70093_af()) {
                lift += 25f;
//#if MC >= 10800
                GL11.glTranslatef(0f, 0.142f, -0.0178f);
//#endif
            }
            GL11.glRotatef(6f + back / 2f + lift, 1f, 0f, 0f);
            GL11.glRotatef(side / 2f, 0f, 0f, 1f);
            GL11.glRotatef(180f - side / 2f, 0f, 1f, 0f);
//#if MC >= 10800
            ((ModelPlayer) model).func_178728_c(PIXEL); // renderCape
//#else
            model.func_78111_c(PIXEL); // renderCloak
//#endif
            Look.drawn++;
        } finally {
            GL11.glPopMatrix();
        }
    }

    private static double lerp(float h, double a, double b) {
        return a + (b - a) * h;
    }
}
