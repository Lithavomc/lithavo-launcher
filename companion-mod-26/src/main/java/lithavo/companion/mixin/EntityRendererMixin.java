package lithavo.companion.mixin;

import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.entity.EntityRenderer;
import net.minecraft.network.chat.Component;
import net.minecraft.world.entity.Entity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;
import lithavo.companion.Badge;

/** Pseudo affiché au-dessus de la tête des joueurs. */
@Mixin(EntityRenderer.class)
public abstract class EntityRendererMixin {
    @Inject(method = "getNameTag", at = @At("RETURN"), cancellable = true)
    private void lithavo$badge(Entity entity, CallbackInfoReturnable<Component> cir) {
        if (!(entity instanceof AbstractClientPlayer player)) return;
        Component name = cir.getReturnValue();
        Component out = Badge.decorate(player.getUUID(), name);
        if (out != name) cir.setReturnValue(out);
    }
}
