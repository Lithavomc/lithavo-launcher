//#if MC == 12101
package lithavo.companion.mixin;

import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.network.chat.Component;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.ModifyArg;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;
import lithavo.companion.LithavoCompanion;
import lithavo.companion.TitleLayout;

@Mixin(TitleScreen.class)
public abstract class TitleScreenMixin extends Screen {
    @Shadow
    private float panoramaFade;

    @Unique
    private int lithavo$colX = -1;
    @Unique
    private int lithavo$realmsDx;
    @Unique
    private static boolean lithavo$warned;

    protected TitleScreenMixin(Component title) {
        super(title);
    }

    @Inject(method = "init", at = @At("TAIL"))
    private void lithavo$layout(CallbackInfo ci) {
        lithavo$colX = -1;
        try {
            TitleLayout.Result r = TitleLayout.apply(this.children(), this.width, this.height);
            if (r != null) {
                lithavo$colX = r.colX();
                lithavo$realmsDx = r.realmsDx();
            }
        } catch (Throwable t) {
            if (!lithavo$warned) LithavoCompanion.LOG.warn("[Lithavo] disposition de l'écran titre ignorée", t);
            lithavo$warned = true;
        }
    }

    @Inject(method = "render", at = @At(value = "INVOKE", target = "Lnet/minecraft/client/gui/screens/TitleScreen;renderPanorama(Lnet/minecraft/client/gui/GuiGraphics;F)V", shift = At.Shift.AFTER))
    private void lithavo$panel(GuiGraphics g, int mouseX, int mouseY, float partialTick, CallbackInfo ci) {
        if (lithavo$colX >= 0) TitleLayout.drawPanel(g, lithavo$colX, this.height, this.panoramaFade);
    }

    @ModifyArg(method = "render", at = @At(value = "INVOKE", target = "Lnet/minecraft/client/gui/components/LogoRenderer;renderLogo(Lnet/minecraft/client/gui/GuiGraphics;IF)V"), index = 1)
    private int lithavo$logoWidth(int screenWidth) {
        return lithavo$colX >= 0 ? 2 * (lithavo$colX + 100) : screenWidth;
    }

    @ModifyArg(method = "render", at = @At(value = "INVOKE", target = "Lnet/minecraft/client/gui/components/SplashRenderer;render(Lnet/minecraft/client/gui/GuiGraphics;ILnet/minecraft/client/gui/Font;I)V"), index = 1)
    private int lithavo$splashWidth(int screenWidth) {
        return lithavo$colX >= 0 ? 2 * (lithavo$colX + 100) : screenWidth;
    }

    // Icônes de notification Realms : dessinées à côté du bouton Realms, qui a bougé avec la colonne
    @Inject(method = "render", at = @At(value = "INVOKE", target = "Lcom/mojang/realmsclient/gui/screens/RealmsNotificationsScreen;render(Lnet/minecraft/client/gui/GuiGraphics;IIF)V"))
    private void lithavo$realmsBefore(GuiGraphics g, int mouseX, int mouseY, float partialTick, CallbackInfo ci) {
        if (lithavo$colX >= 0) {
            g.pose().pushPose();
            g.pose().translate(lithavo$realmsDx, 0, 0);
        }
    }

    @Inject(method = "render", at = @At(value = "INVOKE", target = "Lcom/mojang/realmsclient/gui/screens/RealmsNotificationsScreen;render(Lnet/minecraft/client/gui/GuiGraphics;IIF)V", shift = At.Shift.AFTER))
    private void lithavo$realmsAfter(GuiGraphics g, int mouseX, int mouseY, float partialTick, CallbackInfo ci) {
        if (lithavo$colX >= 0) g.pose().popPose();
    }
}
//#endif
