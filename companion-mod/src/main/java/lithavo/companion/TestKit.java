package lithavo.companion;

import com.mojang.authlib.GameProfile;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.components.AbstractButton;
import net.minecraft.client.gui.components.events.GuiEventListener;
import net.minecraft.client.gui.screens.PauseScreen;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.gui.screens.inventory.InventoryScreen;
//#if MC >= 12109
import net.minecraft.client.KeyboardHandler;
import net.minecraft.client.input.KeyEvent;
//#endif
import net.minecraft.client.multiplayer.PlayerInfo;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.player.RemotePlayer;
import net.minecraft.client.resources.language.I18n;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import sun.misc.Unsafe;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

/** Gestes des auto-tests (voir SelfTest et Tests) pour cette famille de versions. Jamais utilisé en dehors d'eux. */
final class TestKit {
    /** monde plat préparé par le script d'essai dans saves/ */
    private static final String WORLD = "lithavo-essai";

    private TestKit() {
    }

    private static Minecraft mc() {
        return Minecraft.getInstance();
    }

    static void hideWindow() {
//#if MC >= 12109
        org.lwjgl.glfw.GLFW.glfwHideWindow(mc().getWindow().handle());
//#else
        org.lwjgl.glfw.GLFW.glfwHideWindow(window());
//#endif
    }

    static boolean titleShown() {
        Minecraft mc = mc();
        // écran d'accueil de l'accessibilité, au premier démarrage d'une instance
        if (mc.screen != null && mc.getOverlay() == null && mc.screen.getClass().getName().contains("Onboarding")) mc.setScreen(new TitleScreen());
        return mc.screen instanceof TitleScreen && mc.getOverlay() == null;
    }

    static void openWorld() {
        Minecraft mc = mc();
//#if MC >= 12005
        mc.createWorldOpenFlows().openWorld(WORLD, () -> Tests.log("ouverture du monde annulée"));
//#elif MC >= 12003
        mc.createWorldOpenFlows().checkForBackupAndLoad(WORLD, () -> Tests.log("ouverture du monde annulée"));
//#elif MC >= 11900
        mc.createWorldOpenFlows().loadLevel(mc.screen, WORLD);
//#elif MC >= 11600
        mc.loadLevel(WORLD);
//#else
        mc.selectLevel(WORLD, WORLD, null);
//#endif
    }

    /** Répond « continuer » aux questions posées à l'ouverture d'un monde plus ancien. */
    static void confirm() throws Exception {
        Screen s = mc().screen;
        if (s == null) return;
        for (String key : new String[] {"selectWorld.backupJoinSkipButton", "gui.proceed", "gui.yes", "gui.continue"}) {
            for (GuiEventListener l : s.children()) {
                if (!(l instanceof AbstractButton)) continue;
                AbstractButton b = (AbstractButton) l;
//#if MC >= 11600
                if (!b.getMessage().getString().equals(I18n.get(key))) continue;
//#else
                if (!b.getMessage().equals(I18n.get(key))) continue;
//#endif
                Tests.log("confirmation : " + key);
//#if MC >= 12109
                b.onPress(new KeyEvent(257, 0, 0));
//#else
                b.onPress();
//#endif
                return;
            }
        }
    }

    static void quit() {
        mc().stop();
    }

    static void pauseScreen() {
        mc().setScreen(new PauseScreen(true));
    }

    static void closeScreen() {
        mc().setScreen(null);
    }

    static void openInventory() {
        mc().setScreen(new InventoryScreen(mc().player));
    }

    static boolean wheelOpen() {
        return mc().screen instanceof EmoteWheelScreen;
    }

    static void hideHud(boolean hidden) {
        mc().options.hideGui = hidden;
    }

    static void lookAhead() {
//#if MC >= 11700
        mc().player.setXRot(0f);
//#else
        mc().player.xRot = 0f;
//#endif
    }

//#if MC < 12109
    private static long window() {
//#if MC >= 11500
        return mc().getWindow().getWindow();
//#else
        return mc().window.getWindow();
//#endif
    }
//#endif

    private static void press(net.minecraft.client.KeyMapping k, boolean down) {
//#if MC >= 11500
        k.setDown(down);
//#else
        net.minecraft.client.KeyMapping.set(com.mojang.blaze3d.platform.InputConstants.getKey(k.saveString()), down);
//#endif
    }

    static void walk(boolean down) {
        press(mc().options.keyUp, down);
    }

    static void playerList(boolean down) {
        press(mc().options.keyPlayerList, down);
    }

    /** Touche de la roue, par le même chemin que le clavier. */
    static void pressEmoteKey(boolean down) {
        Minecraft mc = mc();
//#if MC >= 12109
        try {
            for (Method m : KeyboardHandler.class.getDeclaredMethods()) {
                Class<?>[] p = m.getParameterTypes();
                if (p.length != 3 || p[2] != KeyEvent.class) continue;
                m.setAccessible(true);
                m.invoke(mc.keyboardHandler, mc.getWindow().handle(), down ? 1 : 0, new KeyEvent(Emotes.key(), 0, 0));
                return;
            }
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
//#else
        mc.keyboardHandler.keyPress(window(), Emotes.key(), 0, down ? 1 : 0, 0);
//#endif
    }

    static void shot(String file, Consumer<String> done) {
        Minecraft mc = mc();
//#if MC >= 12106
        Screenshot.grab(mc.gameDirectory, file, mc.getMainRenderTarget(), 1, c -> done.accept(c.getString()));
//#elif MC >= 11701
        Screenshot.grab(mc.gameDirectory, file, mc.getMainRenderTarget(), c -> done.accept(c.getString()));
//#else
        Screenshot.grab(mc.gameDirectory, file, mc.getMainRenderTarget().width, mc.getMainRenderTarget().height, mc.getMainRenderTarget(), c -> done.accept(c.getString()));
//#endif
    }

    // ------------------------------------------------------------------ faux joueurs

    /** Tous les éléments d'apparence sont affichés (cape comprise), comme un joueur aux réglages d'origine. */
    private static final class FakePlayer extends RemotePlayer {
        FakePlayer(Minecraft mc, GameProfile profile) {
//#if MC >= 11900 && MC < 11903
            super(mc.level, profile, null);
//#else
            super(mc.level, profile);
//#endif
            entityData.set(DATA_PLAYER_MODE_CUSTOMISATION, (byte) 127);
        }
    }

    private static Unsafe unsafe() throws ReflectiveOperationException {
        Field f = Unsafe.class.getDeclaredField("theUnsafe");
        f.setAccessible(true);
        return (Unsafe) f.get(null);
    }

    /** Copie de la ligne du joueur local dans la liste des joueurs, au nom d'un autre. */
    private static PlayerInfo info(GameProfile profile) throws ReflectiveOperationException {
        Unsafe u = unsafe();
        PlayerInfo mine = mc().getConnection().getPlayerInfo(mc().player.getUUID());
        PlayerInfo copy = (PlayerInfo) u.allocateInstance(PlayerInfo.class);
        for (Field f : PlayerInfo.class.getDeclaredFields()) {
            if (Modifier.isStatic(f.getModifiers())) continue;
            long at = u.objectFieldOffset(f);
            Class<?> t = f.getType();
            if (t == GameProfile.class) u.putObject(copy, at, profile);
            else if (t == int.class) u.putInt(copy, at, u.getInt(mine, at));
            else if (t == long.class) u.putLong(copy, at, u.getLong(mine, at));
            else if (t == boolean.class) u.putBoolean(copy, at, u.getBoolean(mine, at));
            else if (!t.isPrimitive()) u.putObject(copy, at, u.getObject(mine, at));
        }
        return copy;
    }

    @SuppressWarnings("unchecked")
    static void addPlayers() {
        Minecraft mc = mc();
        double side = -1.1;
        try {
            for (UUID id : new UUID[] {Tests.KNOWN, Tests.UNKNOWN}) {
                GameProfile profile = new GameProfile(id, id == Tests.KNOWN ? "Lina" : "Robin_07");
                PlayerInfo info = info(profile);
                for (Class<?> c = mc.getConnection().getClass(); c != Object.class; c = c.getSuperclass()) {
                    for (Field f : c.getDeclaredFields()) {
                        if (Modifier.isStatic(f.getModifiers())) continue;
                        if (!Map.class.isAssignableFrom(f.getType()) && !Set.class.isAssignableFrom(f.getType())) continue;
                        f.setAccessible(true);
                        Object v = f.get(mc.getConnection());
                        if (v instanceof Map) {
                            Map<Object, Object> m = (Map<Object, Object>) v;
                            if (m.values().stream().anyMatch(x -> x instanceof PlayerInfo) && m.keySet().stream().allMatch(k -> k instanceof UUID)) m.put(id, info);
                        } else if (v != null) {
                            Set<Object> s = (Set<Object>) v;
                            if (s.stream().anyMatch(x -> x instanceof PlayerInfo)) s.add(info);
                        }
                    }
                }
                RemotePlayer p = new FakePlayer(mc, profile);
                int entity = id == Tests.KNOWN ? 900001 : 900002;
                p.setId(entity);
                // à moins de trois blocs devant le joueur
                double yaw = Math.toRadians(yaw());
                double[] at = Platform.position(mc.player);
                place(p, at[0] - Math.sin(yaw) * 2.7 + Math.cos(yaw) * side, at[1], at[2] + Math.cos(yaw) * 2.7 + Math.sin(yaw) * side, yaw() + 180f);
//#if MC >= 12002
                mc.level.addEntity(p);
//#else
                mc.level.addPlayer(entity, p);
//#endif
                side = 1.1;
            }
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    private static float yaw() {
//#if MC >= 11700
        return mc().player.getYRot();
//#else
        return mc().player.yRot;
//#endif
    }

    private static void place(AbstractClientPlayer p, double x, double y, double z, float yaw) {
//#if MC >= 12105
        p.snapTo(x, y, z, yaw, 0f);
//#else
        p.moveTo(x, y, z, yaw, 0f);
//#endif
        p.yBodyRot = p.yBodyRotO = p.yHeadRot = p.yHeadRotO = yaw;
    }

    /** Tourne ce joueur, par rapport au joueur local. */
    static void turn(Object o, float offset) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
        double[] at = Platform.position(p);
        place(p, at[0], at[1], at[2], yaw() + offset);
    }

    static void move(Object o, double by) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
        double[] at = Platform.position(p);
        place(p, at[0] + by, at[1], at[2] + by, yaw() + 180f);
    }

    static void equip(Object armor, Object elytra) {
        ((AbstractClientPlayer) elytra).setItemSlot(EquipmentSlot.CHEST, new ItemStack(Items.ELYTRA));
        ((AbstractClientPlayer) armor).setItemSlot(EquipmentSlot.CHEST, new ItemStack(Items.DIAMOND_CHESTPLATE));
        ((AbstractClientPlayer) armor).setItemSlot(EquipmentSlot.LEGS, new ItemStack(Items.DIAMOND_LEGGINGS));
    }
}
