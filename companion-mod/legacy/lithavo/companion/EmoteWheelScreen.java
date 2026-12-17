package lithavo.companion;

import net.minecraft.client.gui.FontRenderer;
import net.minecraft.client.gui.Gui;
import net.minecraft.client.gui.GuiScreen;
import org.lwjgl.input.Keyboard;

import java.util.List;

/** Écran de la roue des émotes (voir Wheel). */
public final class EmoteWheelScreen extends GuiScreen {
    private final Wheel wheel;

    EmoteWheelScreen(List<Emotes.Emote> emotes) {
        wheel = new Wheel(emotes, () -> Platform.mc().func_147108_a(null));
    }

    /** doesGuiPauseGame */
    @Override
    public boolean func_73868_f() {
        return false;
    }

    /** drawScreen */
    @Override
    public void func_73863_a(int mouseX, int mouseY, float partialTick) {
        func_73733_a(0, 0, field_146294_l, field_146295_m, 0x38000000, 0x60000000); // drawGradientRect, width, height
        FontRenderer font = field_146289_q;
        wheel.draw(new Wheel.Canvas() {
            @Override
            public void fill(int x0, int y0, int x1, int y1, int color) {
                Gui.func_73734_a(x0, y0, x1, y1, color); // drawRect
            }

            @Override
            public void text(String s, int x, int y, int color, boolean shadow) {
                // drawStringWithShadow, drawString
//#if MC >= 10800
                if (shadow) font.func_175063_a(s, x, y, color);
//#else
                if (shadow) font.func_78261_a(s, x, y, color);
//#endif
                else font.func_78276_b(s, x, y, color);
            }

            @Override
            public int width(String s) {
                return font.func_78256_a(s); // getStringWidth
            }
        }, field_146294_l, field_146295_m, mouseX, mouseY);
    }

    /** handleKeyboardInput : le relâchement de la touche compte aussi */
    @Override
    public void func_146282_l() {
        if (!key(Platform.ascii(Keyboard.getEventKey()), Keyboard.getEventKeyState())) super.func_146282_l();
    }

    boolean key(int key, boolean down) {
        if (key == Emotes.key()) Emotes.onKey(down, false, false);
        return down ? wheel.keyPressed(key) : wheel.keyReleased(key);
    }

    /** mouseClicked */
    @Override
    protected void func_73864_a(int mouseX, int mouseY, int button) {
        if (button == 0) wheel.click(mouseX, mouseY);
    }
}
