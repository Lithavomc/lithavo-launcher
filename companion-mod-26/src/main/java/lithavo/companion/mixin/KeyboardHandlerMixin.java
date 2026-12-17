package lithavo.companion.mixin;

import net.minecraft.client.KeyboardHandler;
import net.minecraft.client.Minecraft;
import net.minecraft.client.input.KeyEvent;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import lithavo.companion.Emotes;
import lithavo.companion.Platform;

/** Touche de la roue des émotes (lue sans l'enregistrer parmi les commandes du jeu ; rien n'est intercepté). */
@Mixin(KeyboardHandler.class)
public abstract class KeyboardHandlerMixin {
    @Inject(method = "keyPress(JILnet/minecraft/client/input/KeyEvent;)V", at = @At("HEAD"))
    private void lithavo$emoteKey(long window, int action, KeyEvent event, CallbackInfo ci) {
        if (Platform.ascii(event.key()) != Emotes.key() || window != Minecraft.getInstance().getWindow().handle()) return;
        Emotes.onKey(action != 0, action == 1, event.hasShiftDown() || event.hasControlDown() || event.hasAltDown());
    }
}
