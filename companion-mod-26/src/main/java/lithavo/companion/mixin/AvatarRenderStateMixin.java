package lithavo.companion.mixin;

import net.minecraft.client.renderer.entity.state.AvatarRenderState;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import lithavo.companion.Emotes;
import lithavo.companion.Look;
import lithavo.companion.Worn;

/** L'état de dessin d'un joueur porte aussi sa tenue et son émote. */
@Mixin(AvatarRenderState.class)
public abstract class AvatarRenderStateMixin implements Worn {
    @Unique
    private Look lithavo$look;
    @Unique
    private Emotes.Posture lithavo$posture;

    @Override
    public Look lithavo$look() {
        return lithavo$look;
    }

    @Override
    public Emotes.Posture lithavo$posture() {
        return lithavo$posture;
    }

    @Override
    public void lithavo$wear(Look look, Emotes.Posture posture) {
        lithavo$look = look;
        lithavo$posture = posture;
    }
}
