package lithavo.companion;

//#if MC >= 11600 && MC < 12000
import com.mojang.blaze3d.vertex.PoseStack;
//#endif
//#if MC >= 12000
import net.minecraft.client.gui.GuiGraphics;
//#endif
import net.minecraft.client.gui.screens.Screen;
//#if MC >= 12109
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.input.MouseButtonEvent;
//#endif
//#if MC >= 11900
import net.minecraft.network.chat.Component;
//#else
import net.minecraft.network.chat.TextComponent;
//#endif

import java.util.List;

/** Écran de la roue des émotes (voir Wheel). */
public final class EmoteWheelScreen extends Screen {
    private final Wheel wheel;

    public EmoteWheelScreen(List<Emotes.Emote> emotes) {
//#if MC >= 11900
        super(Component.literal(Emotes.title()));
//#else
        super(new TextComponent(Emotes.title()));
//#endif
        this.wheel = new Wheel(emotes, this::onClose);
    }

    @Override
    public boolean isPauseScreen() {
        return false;
    }

//#if MC >= 12002
    @Override
    public void renderBackground(GuiGraphics g, int mouseX, int mouseY, float partialTick) {
        g.fillGradient(0, 0, width, height, 0x38000000, 0x60000000);
    }
//#endif

//#if MC >= 12000
    @Override
    public void render(GuiGraphics g, int mouseX, int mouseY, float partialTick) {
//#if MC < 12002
        g.fillGradient(0, 0, width, height, 0x38000000, 0x60000000);
//#endif
        super.render(g, mouseX, mouseY, partialTick);
        wheel.draw(new Wheel.Canvas() {
            @Override
            public void fill(int x0, int y0, int x1, int y1, int color) {
                g.fill(x0, y0, x1, y1, color);
            }

            @Override
            public void text(String s, int x, int y, int color, boolean shadow) {
                g.drawString(font, s, x, y, color, shadow);
            }

            @Override
            public int width(String s) {
                return font.width(s);
            }
        }, width, height, mouseX, mouseY);
    }
//#elif MC >= 11600
    @Override
    public void render(PoseStack pose, int mouseX, int mouseY, float partialTick) {
        fillGradient(pose, 0, 0, width, height, 0x38000000, 0x60000000);
        super.render(pose, mouseX, mouseY, partialTick);
        wheel.draw(new Wheel.Canvas() {
            @Override
            public void fill(int x0, int y0, int x1, int y1, int color) {
                EmoteWheelScreen.fill(pose, x0, y0, x1, y1, color);
            }

            @Override
            public void text(String s, int x, int y, int color, boolean shadow) {
                if (shadow) font.drawShadow(pose, s, x, y, color);
                else font.draw(pose, s, x, y, color);
            }

            @Override
            public int width(String s) {
                return font.width(s);
            }
        }, width, height, mouseX, mouseY);
    }
//#else
    @Override
    public void render(int mouseX, int mouseY, float partialTick) {
        fillGradient(0, 0, width, height, 0x38000000, 0x60000000);
        super.render(mouseX, mouseY, partialTick);
        wheel.draw(new Wheel.Canvas() {
            @Override
            public void fill(int x0, int y0, int x1, int y1, int color) {
                EmoteWheelScreen.fill(x0, y0, x1, y1, color);
            }

            @Override
            public void text(String s, int x, int y, int color, boolean shadow) {
                if (shadow) font.drawShadow(s, x, y, color);
                else font.draw(s, x, y, color);
            }

            @Override
            public int width(String s) {
                return font.width(s);
            }
        }, width, height, mouseX, mouseY);
    }
//#endif

    // les codes des lettres et des chiffres (GLFW) sont leurs caractères ASCII

//#if MC >= 12109
    @Override
    public boolean keyPressed(KeyEvent e) {
        return wheel.keyPressed(e.key()) || super.keyPressed(e);
    }

    @Override
    public boolean keyReleased(KeyEvent e) {
        return wheel.keyReleased(e.key()) || super.keyReleased(e);
    }

    @Override
    public boolean mouseClicked(MouseButtonEvent e, boolean doubled) {
        if (e.button() != 0) return super.mouseClicked(e, doubled);
        wheel.click(e.x(), e.y());
        return true;
    }
//#else
    @Override
    public boolean keyPressed(int keyCode, int scanCode, int modifiers) {
        return wheel.keyPressed(keyCode) || super.keyPressed(keyCode, scanCode, modifiers);
    }

    @Override
    public boolean keyReleased(int keyCode, int scanCode, int modifiers) {
        return wheel.keyReleased(keyCode) || super.keyReleased(keyCode, scanCode, modifiers);
    }

    @Override
    public boolean mouseClicked(double mouseX, double mouseY, int button) {
        if (button != 0) return super.mouseClicked(mouseX, mouseY, button);
        wheel.click(mouseX, mouseY);
        return true;
    }
//#endif
}
