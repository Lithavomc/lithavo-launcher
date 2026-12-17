//#if MC >= 11500 && MC < 12102
package lithavo.companion.mixin;

import lithavo.companion.CosmeticsLayer;
import lithavo.companion.Emotes;
import net.minecraft.client.model.PlayerModel;
import net.minecraft.world.entity.LivingEntity;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Posture de l'émote appliquée après l'animation du jeu (uniquement pendant le rendu d'un joueur en entier). */
@Mixin(PlayerModel.class)
public abstract class PlayerModelMixin {
    @Inject(method = "setupAnim(Lnet/minecraft/world/entity/LivingEntity;FFFFF)V", at = @At("TAIL"))
    private void lithavo$emote(LivingEntity entity, float limbSwing, float limbSwingAmount, float ageInTicks, float netHeadYaw, float headPitch, CallbackInfo ci) {
        Emotes.Posture p = CosmeticsLayer.posture;
        if (p == null) return;
        PlayerModel<?> m = (PlayerModel<?>) (Object) this;
        p.apply(m.head, m.body, m.rightArm, m.leftArm, m.rightLeg, m.leftLeg);
        m.hat.copyFrom(m.head);
        m.jacket.copyFrom(m.body);
        m.rightSleeve.copyFrom(m.rightArm);
        m.leftSleeve.copyFrom(m.leftArm);
        m.rightPants.copyFrom(m.rightLeg);
        m.leftPants.copyFrom(m.leftLeg);
    }
}
//#endif
