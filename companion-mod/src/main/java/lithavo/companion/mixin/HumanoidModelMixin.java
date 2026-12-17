//#if MC >= 12102
package lithavo.companion.mixin;

import lithavo.companion.Emotes;
import lithavo.companion.Worn;
import net.minecraft.client.model.HumanoidModel;
import net.minecraft.client.renderer.entity.state.HumanoidRenderState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Posture de l'émote appliquée après l'animation du jeu, au joueur comme à son armure et à sa cape. */
@Mixin(HumanoidModel.class)
public abstract class HumanoidModelMixin {
    @Inject(method = "setupAnim(Lnet/minecraft/client/renderer/entity/state/HumanoidRenderState;)V", at = @At("TAIL"))
    private void lithavo$emote(HumanoidRenderState state, CallbackInfo ci) {
        Emotes.Posture p = state instanceof Worn ? ((Worn) state).lithavo$posture() : null;
        if (p == null) return;
        HumanoidModel<?> m = (HumanoidModel<?>) (Object) this;
        p.apply(m.head, m.body, m.rightArm, m.leftArm, m.rightLeg, m.leftLeg);
    }
}
//#endif
