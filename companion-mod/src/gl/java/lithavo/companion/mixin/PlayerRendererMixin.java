//#if MC < 11500
package lithavo.companion.mixin;

import lithavo.companion.Badge;
import lithavo.companion.CosmeticsLayer;
import lithavo.companion.Emotes;
import lithavo.companion.Look;
import lithavo.companion.Looks;
import net.minecraft.client.model.PlayerModel;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.entity.EntityRenderDispatcher;
import net.minecraft.client.renderer.entity.LivingEntityRenderer;
import net.minecraft.client.renderer.entity.player.PlayerRenderer;
import net.minecraft.world.entity.EquipmentSlot;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.ModifyVariable;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(PlayerRenderer.class)
public abstract class PlayerRendererMixin extends LivingEntityRenderer<AbstractClientPlayer, PlayerModel<AbstractClientPlayer>> {
    protected PlayerRendererMixin(EntityRenderDispatcher dispatcher, PlayerModel<AbstractClientPlayer> model, float shadow) {
        super(dispatcher, model, shadow);
    }

    @Inject(method = "<init>(Lnet/minecraft/client/renderer/entity/EntityRenderDispatcher;Z)V", at = @At("TAIL"))
    private void lithavo$addLayer(EntityRenderDispatcher dispatcher, boolean slim, CallbackInfo ci) {
        this.addLayer(new CosmeticsLayer(this));
    }

    // Émotes : la posture n'est appliquée que pendant le rendu du joueur en entier (pas à la main en vue subjective).
    @Inject(method = "render(Lnet/minecraft/client/player/AbstractClientPlayer;DDDFF)V", at = @At("HEAD"))
    private void lithavo$emoteBegin(AbstractClientPlayer player, double x, double y, double z, float yaw, float partialTick, CallbackInfo ci) {
        CosmeticsLayer.posture = Emotes.posture(player);
    }

    @Inject(method = "render(Lnet/minecraft/client/player/AbstractClientPlayer;DDDFF)V", at = @At("RETURN"))
    private void lithavo$emoteEnd(AbstractClientPlayer player, double x, double y, double z, float yaw, float partialTick, CallbackInfo ci) {
        CosmeticsLayer.posture = null;
    }

    @Inject(method = "setupRotations(Lnet/minecraft/client/player/AbstractClientPlayer;FFF)V", at = @At("TAIL"))
    private void lithavo$emoteRoot(AbstractClientPlayer player, float bob, float bodyYaw, float partialTick, CallbackInfo ci) {
        if (CosmeticsLayer.posture != null) CosmeticsLayer.posture.applyRoot(null);
    }

    // Position des arguments donnée à la main : avec « argsOnly », Mixin 0.8.2 compte les « double » pour une seule case.

    /** Pseudo affiché au-dessus de la tête. */
    @ModifyVariable(method = "renderNameTags(Lnet/minecraft/client/player/AbstractClientPlayer;DDDLjava/lang/String;D)V", at = @At("HEAD"), index = 8)
    private String lithavo$badge(String name, AbstractClientPlayer player) {
        return Badge.decorate(player.getUUID(), name);
    }

    /** Pseudo remonté au-dessus d'un chapeau haut ou d'une auréole, pour rester lisible. */
    @ModifyVariable(method = "renderNameTags(Lnet/minecraft/client/player/AbstractClientPlayer;DDDLjava/lang/String;D)V", at = @At("HEAD"), index = 4)
    private double lithavo$nameLift(double y, AbstractClientPlayer player) {
        Look look = Looks.of(player);
        return look == null ? y : y + look.nameLift(!player.getItemBySlot(EquipmentSlot.HEAD).isEmpty());
    }

    @Inject(method = "renderRightHand", at = @At("HEAD"))
    private void lithavo$emoteHand(AbstractClientPlayer player, CallbackInfo ci) {
        CosmeticsLayer.posture = null;
    }
}
//#endif
