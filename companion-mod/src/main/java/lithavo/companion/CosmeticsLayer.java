//#if MC >= 11500
package lithavo.companion;

import com.mojang.blaze3d.vertex.PoseStack;
//#if MC >= 12111
import net.minecraft.client.model.player.PlayerModel;
//#else
import net.minecraft.client.model.PlayerModel;
//#endif
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.player.AbstractClientPlayer;
//#if MC >= 12109
import net.minecraft.client.renderer.SubmitNodeCollector;
//#else
import net.minecraft.client.renderer.MultiBufferSource;
//#endif
//#if MC >= 12111
import net.minecraft.client.renderer.rendertype.RenderType;
import net.minecraft.client.renderer.rendertype.RenderTypes;
//#else
import net.minecraft.client.renderer.RenderType;
//#endif
import net.minecraft.client.renderer.entity.RenderLayerParent;
import net.minecraft.client.renderer.entity.layers.RenderLayer;
//#if MC >= 12109
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
//#elif MC >= 12102
import net.minecraft.client.renderer.entity.state.PlayerRenderState;
//#endif
import net.minecraft.client.renderer.texture.OverlayTexture;
//#if MC >= 12111
import net.minecraft.resources.Identifier;
//#else
import net.minecraft.resources.ResourceLocation;
//#endif
import net.minecraft.util.Mth;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.entity.player.PlayerModelPart;
import net.minecraft.world.item.Items;

/** Couche de rendu ajoutée aux joueurs : cosmétiques attachés à la tête ou au torse, et cape (jusqu'à la 1.21.1). */
//#if MC >= 12109
public final class CosmeticsLayer extends RenderLayer<AvatarRenderState, PlayerModel> {
//#elif MC >= 12102
public final class CosmeticsLayer extends RenderLayer<PlayerRenderState, PlayerModel> {
//#else
public final class CosmeticsLayer extends RenderLayer<AbstractClientPlayer, PlayerModel<AbstractClientPlayer>> {
    /** Posture de l'émote du joueur en cours de rendu (posée par PlayerRendererMixin), ou null. */
    public static Emotes.Posture posture;
//#endif
    private static final int FULL_BRIGHT = 0xF000F0;
    private static boolean warned;

//#if MC >= 12109
    public CosmeticsLayer(RenderLayerParent<AvatarRenderState, PlayerModel> parent) {
//#elif MC >= 12102
    public CosmeticsLayer(RenderLayerParent<PlayerRenderState, PlayerModel> parent) {
//#else
    public CosmeticsLayer(RenderLayerParent<AbstractClientPlayer, PlayerModel<AbstractClientPlayer>> parent) {
//#endif
        super(parent);
    }

    private static RenderType cutout(Object texture) {
//#if MC >= 12111
        return RenderTypes.entityCutoutNoCull((Identifier) texture);
//#else
        return RenderType.entityCutoutNoCull((ResourceLocation) texture);
//#endif
    }

    private static void warn(Throwable e) {
        if (!warned) LithavoCompanion.LOG.warn("[Lithavo] rendu des cosmétiques interrompu", e);
        warned = true;
    }

//#if MC >= 12102
    /** Les mêmes objets, à partir de l'état préparé par le jeu (voir Worn). */
    @Override
//#if MC >= 12109
    public void submit(PoseStack pose, SubmitNodeCollector out, int light, AvatarRenderState state, float yRot, float xRot) {
//#else
    public void render(PoseStack pose, MultiBufferSource buffers, int light, PlayerRenderState state, float yRot, float xRot) {
//#endif
        Look look = ((Worn) state).lithavo$look();
        if (look == null || state.isInvisible) return;
        try {
//#if MC >= 12104
            boolean elytra = state.chestEquipment.getItem() == Items.ELYTRA;
            boolean helmet = !state.headEquipment.isEmpty();
//#else
            boolean elytra = state.chestItem.getItem() == Items.ELYTRA;
            boolean helmet = !state.headItem.isEmpty();
//#endif
            for (Look.Group g : look.groups) {
                if (g.hidden(helmet, elytra)) continue;
                int coords = g.glow ? FULL_BRIGHT : light;
                pose.pushPose();
                (g.head ? getParentModel().head : getParentModel().body).translateAndRotate(pose);
                g.place(pose, state.ageInTicks);
//#if MC >= 12109
                out.submitCustomGeometry(pose, cutout(g.textureId()), (at, buffer) -> {
                    PoseStack p = new PoseStack();
                    p.last().set(at);
                    ((ModelPart) g.part()).render(p, buffer, coords, OverlayTexture.NO_OVERLAY);
                });
//#else
                ((ModelPart) g.part()).render(pose, buffers.getBuffer(cutout(g.textureId())), coords, OverlayTexture.NO_OVERLAY);
//#endif
                pose.popPose();
                Look.drawn++;
            }
        } catch (Throwable e) {
            warn(e);
        }
    }
//#else
    /** La cape Lithavo remplace à l'écran la cape officielle. */
    public static boolean replacesCape(AbstractClientPlayer player) {
        Look look = Looks.of(player);
        return look != null && look.cape != null;
    }

    @Override
    public void render(PoseStack pose, MultiBufferSource buffers, int light, AbstractClientPlayer player, float limbSwing, float limbSwingAmount, float partialTick, float ageInTicks, float netHeadYaw, float headPitch) {
        try {
            Look look = Looks.of(player);
            if (look == null) return;
            boolean elytra = player.getItemBySlot(EquipmentSlot.CHEST).getItem() == Items.ELYTRA;
            boolean helmet = !player.getItemBySlot(EquipmentSlot.HEAD).isEmpty();
            if (look.cape != null && !elytra && player.isModelPartShown(PlayerModelPart.CAPE)) renderCape(pose, buffers, light, player, partialTick, look);
            for (Look.Group g : look.groups) {
                if (g.hidden(helmet, elytra)) continue;
                pose.pushPose();
                if (g.head) getParentModel().head.translateAndRotate(pose);
                else getParentModel().body.translateAndRotate(pose);
                g.place(pose, ageInTicks);
                ((ModelPart) g.part()).render(pose, buffers.getBuffer(cutout(g.textureId())), g.glow ? FULL_BRIGHT : light, OverlayTexture.NO_OVERLAY);
                pose.popPose();
                Look.drawn++;
            }
        } catch (Throwable e) {
            warn(e);
        }
    }

    /** Même calcul que la cape du jeu (inclinaison selon le déplacement, la marche et l'accroupissement). */
    private void renderCape(PoseStack pose, MultiBufferSource buffers, int light, AbstractClientPlayer p, float h, Look look) {
        float rad = (float) (Math.PI / 180.0);
        pose.pushPose();
        // pendant une émote qui anime le torse (révérence, danse…), la cape suit le torse
        if (posture != null && posture.body()) getParentModel().body.translateAndRotate(pose);
        pose.translate(0.0F, 0.0F, 0.125F);
        double d = Mth.lerp(h, p.xCloakO, p.xCloak) - Mth.lerp(h, p.xo, p.getX());
        double e = Mth.lerp(h, p.yCloakO, p.yCloak) - Mth.lerp(h, p.yo, p.getY());
        double m = Mth.lerp(h, p.zCloakO, p.zCloak) - Mth.lerp(h, p.zo, p.getZ());
        float n = p.yBodyRotO + Mth.wrapDegrees(p.yBodyRot - p.yBodyRotO) * h;
        double o = Mth.sin(n * rad);
        double q0 = -Mth.cos(n * rad);
        float q = Mth.clamp((float) e * 10.0F, -6.0F, 32.0F);
        float r = Mth.clamp((float) (d * o + m * q0) * 100.0F, 0.0F, 150.0F);
        float side = Mth.clamp((float) (d * q0 - m * o) * 100.0F, -20.0F, 20.0F);
        float bob = Mth.lerp(h, p.oBob, p.bob);
        q += Mth.sin(Mth.lerp(h, p.walkDistO, p.walkDist) * 6.0F) * 32.0F * bob;
        if (p.isCrouching()) q += 25.0F;
        Platform.rotate(pose, (6.0F + r / 2.0F + q) * rad, 0f, 0f);
        Platform.rotate(pose, 0f, (180.0F - side / 2.0F) * rad, side / 2.0F * rad);
        getParentModel().renderCloak(pose, buffers.getBuffer(RenderType.entitySolid((ResourceLocation) look.capeId())), light, OverlayTexture.NO_OVERLAY);
        pose.popPose();
        Look.drawn++;
    }
//#endif
}
//#endif
