//#if MC >= 12102
package lithavo.companion.mixin;

import com.mojang.blaze3d.vertex.PoseStack;
import lithavo.companion.CosmeticsLayer;
import lithavo.companion.Emotes;
import lithavo.companion.Look;
import lithavo.companion.Worn;
//#if MC >= 12111
import net.minecraft.client.model.player.PlayerModel;
//#else
import net.minecraft.client.model.PlayerModel;
//#endif
import net.minecraft.client.renderer.entity.EntityRendererProvider;
import net.minecraft.client.renderer.entity.LivingEntityRenderer;
//#if MC >= 12109
import net.minecraft.client.renderer.SubmitNodeCollector;
import net.minecraft.client.renderer.entity.player.AvatarRenderer;
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
import net.minecraft.client.renderer.state.CameraRenderState;
import net.minecraft.world.entity.Avatar;
import net.minecraft.world.entity.LivingEntity;
//#else
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.entity.player.PlayerRenderer;
import net.minecraft.client.renderer.entity.state.PlayerRenderState;
import net.minecraft.network.chat.Component;
//#endif
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Joueurs, depuis la 1.21.2 : tenue et posture lues quand le jeu prépare leur dessin, couche des cosmétiques, déplacement de l'émote. */
//#if MC >= 12109
@Mixin(AvatarRenderer.class)
public abstract class PlayerStateRendererMixin extends LivingEntityRenderer<LivingEntity, AvatarRenderState, PlayerModel> {
//#else
@Mixin(PlayerRenderer.class)
public abstract class PlayerStateRendererMixin extends LivingEntityRenderer<AbstractClientPlayer, PlayerRenderState, PlayerModel> {
//#endif
    protected PlayerStateRendererMixin(EntityRendererProvider.Context context, PlayerModel model, float shadow) {
        super(context, model, shadow);
    }

    @Inject(method = "<init>", at = @At("TAIL"))
    private void lithavo$addLayer(EntityRendererProvider.Context context, boolean slim, CallbackInfo ci) {
        this.addLayer(new CosmeticsLayer(this));
    }

//#if MC >= 12109
    @Inject(method = "extractRenderState(Lnet/minecraft/world/entity/Avatar;Lnet/minecraft/client/renderer/entity/state/AvatarRenderState;F)V", at = @At("TAIL"))
    private void lithavo$wear(Avatar entity, AvatarRenderState state, float partialTick, CallbackInfo ci) {
        Worn.prepare(entity, state);
    }

    @Inject(method = "setupRotations(Lnet/minecraft/client/renderer/entity/state/AvatarRenderState;Lcom/mojang/blaze3d/vertex/PoseStack;FF)V", at = @At("TAIL"))
    private void lithavo$emoteRoot(AvatarRenderState state, PoseStack pose, float bodyRot, float scale, CallbackInfo ci) {
//#else
    @Inject(method = "extractRenderState(Lnet/minecraft/client/player/AbstractClientPlayer;Lnet/minecraft/client/renderer/entity/state/PlayerRenderState;F)V", at = @At("TAIL"))
    private void lithavo$wear(AbstractClientPlayer entity, PlayerRenderState state, float partialTick, CallbackInfo ci) {
        Worn.prepare(entity, state);
    }

    @Inject(method = "setupRotations(Lnet/minecraft/client/renderer/entity/state/PlayerRenderState;Lcom/mojang/blaze3d/vertex/PoseStack;FF)V", at = @At("TAIL"))
    private void lithavo$emoteRoot(PlayerRenderState state, PoseStack pose, float bodyRot, float scale, CallbackInfo ci) {
//#endif
        Emotes.Posture p = ((Worn) state).lithavo$posture();
        if (p != null) p.applyRoot(pose);
    }

    /** Pseudo remonté au-dessus d'un chapeau haut ou d'une auréole, pour rester lisible. */
//#if MC >= 12109
    @Inject(method = "submitNameTag(Lnet/minecraft/client/renderer/entity/state/AvatarRenderState;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/SubmitNodeCollector;Lnet/minecraft/client/renderer/state/CameraRenderState;)V", at = @At("HEAD"))
    private void lithavo$nameBegin(AvatarRenderState state, PoseStack pose, SubmitNodeCollector out, CameraRenderState camera, CallbackInfo ci) {
        boolean helmet = !state.headEquipment.isEmpty();
//#else
    @Inject(method = "renderNameTag(Lnet/minecraft/client/renderer/entity/state/PlayerRenderState;Lnet/minecraft/network/chat/Component;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("HEAD"))
    private void lithavo$nameBegin(PlayerRenderState state, Component name, PoseStack pose, MultiBufferSource buffers, int light, CallbackInfo ci) {
//#if MC >= 12104
        boolean helmet = !state.headEquipment.isEmpty();
//#else
        boolean helmet = !state.headItem.isEmpty();
//#endif
//#endif
        Look look = ((Worn) state).lithavo$look();
        pose.pushPose();
        if (look != null) pose.translate(0.0, look.nameLift(helmet), 0.0);
    }

//#if MC >= 12109
    @Inject(method = "submitNameTag(Lnet/minecraft/client/renderer/entity/state/AvatarRenderState;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/SubmitNodeCollector;Lnet/minecraft/client/renderer/state/CameraRenderState;)V", at = @At("RETURN"))
    private void lithavo$nameEnd(AvatarRenderState state, PoseStack pose, SubmitNodeCollector out, CameraRenderState camera, CallbackInfo ci) {
//#else
    @Inject(method = "renderNameTag(Lnet/minecraft/client/renderer/entity/state/PlayerRenderState;Lnet/minecraft/network/chat/Component;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("RETURN"))
    private void lithavo$nameEnd(PlayerRenderState state, Component name, PoseStack pose, MultiBufferSource buffers, int light, CallbackInfo ci) {
//#endif
        pose.popPose();
    }
}
//#endif
