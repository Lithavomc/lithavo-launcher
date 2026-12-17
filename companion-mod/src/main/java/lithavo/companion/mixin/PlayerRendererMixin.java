//#if MC >= 11500 && MC < 12102
package lithavo.companion.mixin;

import com.mojang.blaze3d.vertex.PoseStack;
import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.MultiBufferSource;
//#if MC >= 11700
import net.minecraft.client.renderer.entity.EntityRendererProvider;
//#else
import net.minecraft.client.renderer.entity.EntityRenderDispatcher;
//#endif
import net.minecraft.client.renderer.entity.LivingEntityRenderer;
import net.minecraft.client.renderer.entity.player.PlayerRenderer;
import net.minecraft.network.chat.Component;
import net.minecraft.world.entity.EquipmentSlot;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.ModifyVariable;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import lithavo.companion.Badge;
import lithavo.companion.CosmeticsLayer;
import lithavo.companion.Emotes;
import lithavo.companion.Look;
import lithavo.companion.Looks;

@Mixin(PlayerRenderer.class)
public abstract class PlayerRendererMixin extends LivingEntityRenderer<AbstractClientPlayer, PlayerModel<AbstractClientPlayer>> {
//#if MC >= 11700
    protected PlayerRendererMixin(EntityRendererProvider.Context context, PlayerModel<AbstractClientPlayer> model, float shadow) {
        super(context, model, shadow);
    }

    @Inject(method = "<init>", at = @At("TAIL"))
    private void lithavo$addLayer(EntityRendererProvider.Context context, boolean slim, CallbackInfo ci) {
//#else
    protected PlayerRendererMixin(EntityRenderDispatcher dispatcher, PlayerModel<AbstractClientPlayer> model, float shadow) {
        super(dispatcher, model, shadow);
    }

    @Inject(method = "<init>(Lnet/minecraft/client/renderer/entity/EntityRenderDispatcher;Z)V", at = @At("TAIL"))
    private void lithavo$addLayer(EntityRenderDispatcher dispatcher, boolean slim, CallbackInfo ci) {
//#endif
        this.addLayer(new CosmeticsLayer(this));
    }

    // Émotes : la posture n'est appliquée que pendant le rendu du joueur en entier (pas à la main en vue subjective).
    @Inject(method = "render(Lnet/minecraft/client/player/AbstractClientPlayer;FFLcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("HEAD"))
    private void lithavo$emoteBegin(AbstractClientPlayer player, float yaw, float partialTick, PoseStack pose, MultiBufferSource buffers, int light, CallbackInfo ci) {
        CosmeticsLayer.posture = Emotes.posture(player);
    }

    @Inject(method = "render(Lnet/minecraft/client/player/AbstractClientPlayer;FFLcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("RETURN"))
    private void lithavo$emoteEnd(AbstractClientPlayer player, float yaw, float partialTick, PoseStack pose, MultiBufferSource buffers, int light, CallbackInfo ci) {
        CosmeticsLayer.posture = null;
    }

//#if MC >= 12005
    @Inject(method = "setupRotations(Lnet/minecraft/client/player/AbstractClientPlayer;Lcom/mojang/blaze3d/vertex/PoseStack;FFFF)V", at = @At("TAIL"))
    private void lithavo$emoteRoot(AbstractClientPlayer player, PoseStack pose, float bob, float bodyYaw, float partialTick, float scale, CallbackInfo ci) {
//#else
    @Inject(method = "setupRotations(Lnet/minecraft/client/player/AbstractClientPlayer;Lcom/mojang/blaze3d/vertex/PoseStack;FFF)V", at = @At("TAIL"))
    private void lithavo$emoteRoot(AbstractClientPlayer player, PoseStack pose, float bob, float bodyYaw, float partialTick, CallbackInfo ci) {
//#endif
        if (CosmeticsLayer.posture != null) CosmeticsLayer.posture.applyRoot(pose);
    }

    /** Pseudo affiché au-dessus de la tête. */
//#if MC >= 12005
    @ModifyVariable(method = "renderNameTag(Lnet/minecraft/client/player/AbstractClientPlayer;Lnet/minecraft/network/chat/Component;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;IF)V", at = @At("HEAD"), argsOnly = true)
//#elif MC >= 11600
    @ModifyVariable(method = "renderNameTag(Lnet/minecraft/client/player/AbstractClientPlayer;Lnet/minecraft/network/chat/Component;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("HEAD"), argsOnly = true)
//#else
    @ModifyVariable(method = "renderNameTag(Lnet/minecraft/client/player/AbstractClientPlayer;Ljava/lang/String;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("HEAD"), argsOnly = true)
//#endif
//#if MC >= 11600
    private Component lithavo$badge(Component name, AbstractClientPlayer player) {
//#else
    private String lithavo$badge(String name, AbstractClientPlayer player) {
//#endif
        return Badge.decorate(player.getUUID(), name);
    }

    /** Pseudo remonté au-dessus d'un chapeau haut ou d'une auréole, pour rester lisible. */
//#if MC >= 12005
    @Inject(method = "renderNameTag(Lnet/minecraft/client/player/AbstractClientPlayer;Lnet/minecraft/network/chat/Component;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;IF)V", at = @At("HEAD"))
    private void lithavo$nameBegin(AbstractClientPlayer player, Component name, PoseStack pose, MultiBufferSource buffers, int light, float partialTick, CallbackInfo ci) {
//#elif MC >= 11600
    @Inject(method = "renderNameTag(Lnet/minecraft/client/player/AbstractClientPlayer;Lnet/minecraft/network/chat/Component;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("HEAD"))
    private void lithavo$nameBegin(AbstractClientPlayer player, Component name, PoseStack pose, MultiBufferSource buffers, int light, CallbackInfo ci) {
//#else
    @Inject(method = "renderNameTag(Lnet/minecraft/client/player/AbstractClientPlayer;Ljava/lang/String;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("HEAD"))
    private void lithavo$nameBegin(AbstractClientPlayer player, String name, PoseStack pose, MultiBufferSource buffers, int light, CallbackInfo ci) {
//#endif
        Look look = Looks.of(player);
        pose.pushPose();
        if (look != null) pose.translate(0.0, look.nameLift(!player.getItemBySlot(EquipmentSlot.HEAD).isEmpty()), 0.0);
    }

//#if MC >= 12005
    @Inject(method = "renderNameTag(Lnet/minecraft/client/player/AbstractClientPlayer;Lnet/minecraft/network/chat/Component;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;IF)V", at = @At("RETURN"))
    private void lithavo$nameEnd(AbstractClientPlayer player, Component name, PoseStack pose, MultiBufferSource buffers, int light, float partialTick, CallbackInfo ci) {
//#elif MC >= 11600
    @Inject(method = "renderNameTag(Lnet/minecraft/client/player/AbstractClientPlayer;Lnet/minecraft/network/chat/Component;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("RETURN"))
    private void lithavo$nameEnd(AbstractClientPlayer player, Component name, PoseStack pose, MultiBufferSource buffers, int light, CallbackInfo ci) {
//#else
    @Inject(method = "renderNameTag(Lnet/minecraft/client/player/AbstractClientPlayer;Ljava/lang/String;Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;I)V", at = @At("RETURN"))
    private void lithavo$nameEnd(AbstractClientPlayer player, String name, PoseStack pose, MultiBufferSource buffers, int light, CallbackInfo ci) {
//#endif
        pose.popPose();
    }

    @Inject(method = "renderHand", at = @At("HEAD"))
    private void lithavo$emoteHand(CallbackInfo ci) {
        CosmeticsLayer.posture = null;
    }
}
//#endif
