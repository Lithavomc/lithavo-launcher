//#if MC < 11500
package lithavo.companion;

import com.mojang.blaze3d.platform.GLX;
import com.mojang.blaze3d.platform.GlStateManager;
import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.entity.RenderLayerParent;
import net.minecraft.client.renderer.entity.layers.RenderLayer;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.util.Mth;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.player.PlayerModelPart;
import net.minecraft.world.item.Items;
import org.lwjgl.opengl.GL11;

/** Couche de rendu des cosmétiques pour la 1.14.4, qui dessine encore directement avec OpenGL (voir src/main pour la suite). */
public final class CosmeticsLayer extends RenderLayer<AbstractClientPlayer, PlayerModel<AbstractClientPlayer>> {
    /** Posture de l'émote du joueur en cours de rendu (posée par PlayerRendererMixin), ou null. */
    public static Emotes.Posture posture;
    private static final float PIXEL = 0.0625f;
    private static boolean warned;

    public CosmeticsLayer(RenderLayerParent<AbstractClientPlayer, PlayerModel<AbstractClientPlayer>> parent) {
        super(parent);
    }

    /** La cape Lithavo remplace à l'écran la cape officielle. */
    public static boolean replacesCape(AbstractClientPlayer player) {
        Look look = Looks.of(player);
        return look != null && look.cape != null;
    }

    @Override
    public boolean colorsOnDamage() {
        return false;
    }

    @Override
    public void render(AbstractClientPlayer player, float limbSwing, float limbSwingAmount, float partialTick, float ageInTicks, float netHeadYaw, float headPitch, float scale) {
        try {
            Look look = Looks.of(player);
            if (look == null) return;
            boolean elytra = player.getItemBySlot(EquipmentSlot.CHEST).getItem() == Items.ELYTRA;
            boolean helmet = !player.getItemBySlot(EquipmentSlot.HEAD).isEmpty();
            GlStateManager.color4f(1f, 1f, 1f, 1f);
            if (look.cape != null && !elytra && player.isModelPartShown(PlayerModelPart.CAPE)) renderCape(player, partialTick, look);
            for (Look.Group g : look.groups) {
                if (g.hidden(helmet, elytra)) continue;
                bindTexture((ResourceLocation) g.textureId());
                GlStateManager.pushMatrix();
                try {
                    if (player.isVisuallySneaking()) GL11.glTranslatef(0f, 0.2f, 0f);
                    (g.head ? getParentModel().head : getParentModel().body).translateTo(PIXEL);
                    g.place(null, ageInTicks);
                    GlStateManager.disableCull();
                    if (g.glow) GLX.glMultiTexCoord2f(GLX.GL_TEXTURE1, 240f, 240f);
                    ((ModelPart) g.part()).render(PIXEL);
                } finally {
                    if (g.glow) setLightColor(player);
                    GlStateManager.enableCull();
                    GlStateManager.popMatrix();
                }
                Look.drawn++;
            }
        } catch (Throwable e) {
            if (!warned) LithavoCompanion.LOG.warn("[Lithavo] rendu des cosmétiques interrompu", e);
            warned = true;
        }
    }

    /** Même calcul que la cape du jeu (inclinaison selon le déplacement, la marche et l'accroupissement). */
    private void renderCape(AbstractClientPlayer p, float h, Look look) {
        bindTexture((ResourceLocation) look.capeId());
        GlStateManager.pushMatrix();
        // pendant une émote qui anime le torse (révérence, danse…), la cape suit le torse
        if (posture != null && posture.body()) getParentModel().body.translateTo(PIXEL);
        GL11.glTranslatef(0f, 0f, 0.125f);
        double d = Mth.lerp(h, p.xCloakO, p.xCloak) - Mth.lerp(h, p.xo, p.x);
        double e = Mth.lerp(h, p.yCloakO, p.yCloak) - Mth.lerp(h, p.yo, p.y);
        double m = Mth.lerp(h, p.zCloakO, p.zCloak) - Mth.lerp(h, p.zo, p.z);
        float n = (p.yBodyRotO + (p.yBodyRot - p.yBodyRotO)) * (float) (Math.PI / 180);
        double o = Mth.sin(n);
        double q0 = -Mth.cos(n);
        float q = Mth.clamp((float) e * 10f, -6f, 32f);
        float r = Mth.clamp((float) (d * o + m * q0) * 100f, 0f, 150f);
        float side = Mth.clamp((float) (d * q0 - m * o) * 100f, -20f, 20f);
        q += Mth.sin(Mth.lerp(h, p.walkDistO, p.walkDist) * 6f) * 32f * Mth.lerp(h, p.oBob, p.bob);
        if (p.isVisuallySneaking()) q += 25f;
        GL11.glRotatef(6f + r / 2f + q, 1f, 0f, 0f);
        GL11.glRotatef(side / 2f, 0f, 0f, 1f);
        GL11.glRotatef(180f - side / 2f, 0f, 1f, 0f);
        getParentModel().renderCloak(PIXEL);
        GlStateManager.popMatrix();
        Look.drawn++;
    }
}
//#endif
