//#if MC >= 12102
package lithavo.companion.mixin;

import lithavo.companion.Badge;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.entity.EntityRenderer;
import net.minecraft.network.chat.Component;
import net.minecraft.world.entity.Entity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

/** Badge devant le pseudo affiché au-dessus de la tête des joueurs. */
@Mixin(EntityRenderer.class)
public abstract class NameTagMixin {
    @Inject(method = "getNameTag(Lnet/minecraft/world/entity/Entity;)Lnet/minecraft/network/chat/Component;", at = @At("RETURN"), cancellable = true)
    private void lithavo$badge(Entity entity, CallbackInfoReturnable<Component> cir) {
        if (!(entity instanceof AbstractClientPlayer)) return;
        Component name = cir.getReturnValue();
        Component out = Badge.decorate(entity.getUUID(), name);
        if (out != name) cir.setReturnValue(out);
    }
}
//#endif
