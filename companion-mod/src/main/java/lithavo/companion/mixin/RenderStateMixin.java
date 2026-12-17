//#if MC >= 12102
package lithavo.companion.mixin;

import lithavo.companion.Emotes;
import lithavo.companion.Look;
import lithavo.companion.Worn;
//#if MC >= 12109
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
//#else
import net.minecraft.client.renderer.entity.state.PlayerRenderState;
//#endif
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;

/** L'état de dessin d'un joueur porte aussi sa tenue et son émote. */
//#if MC >= 12109
@Mixin(AvatarRenderState.class)
//#else
@Mixin(PlayerRenderState.class)
//#endif
public abstract class RenderStateMixin implements Worn {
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
//#endif
