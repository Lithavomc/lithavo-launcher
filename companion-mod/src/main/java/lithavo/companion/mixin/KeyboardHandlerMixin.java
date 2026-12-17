package lithavo.companion.mixin;

import lithavo.companion.Emotes;
import net.minecraft.client.KeyboardHandler;
import net.minecraft.client.Minecraft;
//#if MC >= 12109
import net.minecraft.client.input.KeyEvent;
//#endif
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

/** Touche de la roue des émotes (lue sans l'enregistrer parmi les commandes du jeu ; rien n'est intercepté). */
@Mixin(KeyboardHandler.class)
public abstract class KeyboardHandlerMixin {
//#if MC >= 12109
    @Inject(method = "keyPress(JILnet/minecraft/client/input/KeyEvent;)V", at = @At("HEAD"))
    private void lithavo$emoteKey(long window, int action, KeyEvent e, CallbackInfo ci) {
        if (e.key() == Emotes.key() && window == Minecraft.getInstance().getWindow().handle()) Emotes.onKey(action != 0, action == 1, e.modifiers() != 0);
    }
//#else
    @Inject(method = "keyPress(JIIII)V", at = @At("HEAD"))
    private void lithavo$emoteKey(long window, int key, int scancode, int action, int modifiers, CallbackInfo ci) {
//#if MC >= 11500
        if (key == Emotes.key() && window == Minecraft.getInstance().getWindow().getWindow()) Emotes.onKey(action != 0, action == 1, modifiers != 0);
//#else
        if (key == Emotes.key() && window == Minecraft.getInstance().window.getWindow()) Emotes.onKey(action != 0, action == 1, modifiers != 0);
//#endif
    }
//#endif
}
