//#if MC >= 11500 && MC < 12102
package lithavo.companion.mixin;

import com.mojang.blaze3d.vertex.PoseStack;
import lithavo.companion.CosmeticsLayer;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.entity.layers.CapeLayer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Quand une cape Lithavo est choisie, la cape officielle n'est pas dessinée en plus. */
@Mixin(CapeLayer.class)
public abstract class CapeLayerMixin {
    @Inject(method = "render(Lcom/mojang/blaze3d/vertex/PoseStack;Lnet/minecraft/client/renderer/MultiBufferSource;ILnet/minecraft/client/player/AbstractClientPlayer;FFFFFF)V", at = @At("HEAD"), cancellable = true)
    private void lithavo$replace(PoseStack pose, MultiBufferSource buffers, int light, AbstractClientPlayer player, float a, float b, float c, float d, float e, float f, CallbackInfo ci) {
        if (CosmeticsLayer.replacesCape(player)) ci.cancel();
    }
}
//#endif
