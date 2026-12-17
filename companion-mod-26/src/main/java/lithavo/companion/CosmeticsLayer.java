package lithavo.companion;

import com.mojang.blaze3d.vertex.PoseStack;
import net.minecraft.client.model.geom.ModelPart;
import net.minecraft.client.model.player.PlayerModel;
import net.minecraft.client.renderer.SubmitNodeCollector;
import net.minecraft.client.renderer.entity.RenderLayerParent;
import net.minecraft.client.renderer.entity.layers.RenderLayer;
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
import net.minecraft.client.renderer.rendertype.RenderTypes;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.resources.Identifier;
import net.minecraft.util.LightCoordsUtil;
import net.minecraft.world.item.Items;

/** Couche de rendu ajoutée aux joueurs : cosmétiques attachés à la tête ou au torse (la cape est celle du jeu, voir Worn). */
public final class CosmeticsLayer extends RenderLayer<AvatarRenderState, PlayerModel> {
    private static boolean warned;

    public CosmeticsLayer(RenderLayerParent<AvatarRenderState, PlayerModel> parent) {
        super(parent);
    }

    @Override
    public void submit(PoseStack pose, SubmitNodeCollector out, int light, AvatarRenderState state, float yRot, float xRot) {
        Look look = ((Worn) state).lithavo$look();
        if (look == null || state.isInvisible) return;
        try {
            boolean elytra = state.chestEquipment.is(Items.ELYTRA);
            boolean helmet = !state.headEquipment.isEmpty();
            for (Look.Group g : look.groups) {
                if (g.hidden(helmet, elytra)) continue;
                int coords = g.glow ? LightCoordsUtil.FULL_BRIGHT : light;
                pose.pushPose();
                (g.head ? getParentModel().head : getParentModel().body).translateAndRotate(pose);
                g.place(pose, state.ageInTicks);
                out.submitCustomGeometry(pose, RenderTypes.entityCutout((Identifier) g.textureId()), (at, buffer) -> {
                    PoseStack p = new PoseStack();
                    p.last().set(at);
                    ((ModelPart) g.part()).render(p, buffer, coords, OverlayTexture.NO_OVERLAY);
                });
                pose.popPose();
                Look.drawn++;
            }
        } catch (Throwable e) {
            if (!warned) LithavoCompanion.LOG.warn("[Lithavo] rendu des cosmétiques interrompu", e);
            warned = true;
        }
    }
}
