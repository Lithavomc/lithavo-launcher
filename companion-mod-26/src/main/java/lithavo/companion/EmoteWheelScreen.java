package lithavo.companion;

import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.network.chat.Component;

import java.util.List;

/** Écran de la roue des émotes (voir Wheel). */
public final class EmoteWheelScreen extends Screen {
    private final Wheel wheel;

    public EmoteWheelScreen(List<Emotes.Emote> emotes) {
        super(Component.literal(Emotes.title()));
        this.wheel = new Wheel(emotes, this::onClose);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }

    // Jusqu'à 26.3, le jeu donne la position de la souris ; en 26.4, les mêmes méthodes n'ont plus qu'un paramètre.

    @Override
    public void extractBackground(GuiGraphicsExtractor g, int mouseX, int mouseY, float partialTick) {
        extractBackground(g);
    }

    public void extractBackground(GuiGraphicsExtractor g) {
        g.fillGradient(0, 0, width, height, 0x38000000, 0x60000000);
    }

    @Override
    public void extractRenderState(GuiGraphicsExtractor g, int mouseX, int mouseY, float partialTick) {
        extractRenderState(g);
    }

    public void extractRenderState(GuiGraphicsExtractor g) {
        Minecraft mc = Minecraft.getInstance();
        wheel.draw(new Wheel.Canvas() {
            @Override
            public void fill(int x0, int y0, int x1, int y1, int color) {
                g.fill(x0, y0, x1, y1, color);
            }

            @Override
            public void text(String s, int x, int y, int color, boolean shadow) {
                g.text(font, s, x, y, color, shadow);
            }

            @Override
            public int width(String s) {
                return font.width(s);
            }
        }, width, height, mc.mouseHandler.getScaledXPos(mc.getWindow()), mc.mouseHandler.getScaledYPos(mc.getWindow()));
    }

    @Override
    public boolean keyPressed(KeyEvent e) {
        return wheel.keyPressed(Platform.ascii(e.key())) || super.keyPressed(e);
    }

    @Override
    public boolean keyReleased(KeyEvent e) {
        return wheel.keyReleased(Platform.ascii(e.key())) || super.keyReleased(e);
    }

    @Override
    public boolean mouseClicked(MouseButtonEvent e, boolean doubled) {
        if (!Platform.leftButton(e.button())) return super.mouseClicked(e, doubled);
        wheel.click(e.x(), e.y());
        return true;
    }
}
