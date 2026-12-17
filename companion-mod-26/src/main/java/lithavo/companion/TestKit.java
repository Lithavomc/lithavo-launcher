package lithavo.companion;

import com.mojang.authlib.GameProfile;
import com.mojang.blaze3d.pipeline.RenderTarget;
import it.unimi.dsi.fastutil.booleans.BooleanConsumer;
import net.minecraft.client.KeyboardHandler;
import net.minecraft.client.Minecraft;
import net.minecraft.client.Screenshot;
import net.minecraft.client.gui.screens.ConfirmScreen;
import net.minecraft.client.gui.screens.PauseScreen;
import net.minecraft.client.gui.screens.TitleScreen;
import net.minecraft.client.gui.screens.inventory.InventoryScreen;
import net.minecraft.client.gui.screens.worldselection.CreateWorldScreen;
import net.minecraft.client.input.KeyEvent;
import net.minecraft.client.multiplayer.PlayerInfo;
import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.player.RemotePlayer;
import net.minecraft.world.entity.EquipmentSlot;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

/** Gestes des auto-tests (voir SelfTest et Tests) pour cette famille de versions. Jamais utilisé en dehors d'eux. */
final class TestKit {
    private TestKit() {
    }

    private static Minecraft mc() {
        return Minecraft.getInstance();
    }

    static void hideWindow() throws ReflectiveOperationException {
        Class.forName("org.lwjgl.glfw.GLFW").getMethod("glfwHideWindow", long.class).invoke(null, mc().getWindow().handle());
    }

    static boolean titleShown() {
        return Platform.screen() instanceof TitleScreen;
    }

    static void openWorld() {
        mc().options.pauseOnLostFocus = false;
        CreateWorldScreen.testWorld(mc(), () -> { });
    }

    /** Écrans intermédiaires de la création d'un monde de test. */
    static void confirm() throws ReflectiveOperationException {
        Object screen = Platform.screen();
        if (screen instanceof CreateWorldScreen) {
            Method create = CreateWorldScreen.class.getDeclaredMethod("onCreate");
            create.setAccessible(true);
            create.invoke(screen);
        } else if (screen instanceof ConfirmScreen) {
            // avertissement du jeu sur les mondes de test, dits expérimentaux
            Field callback = ConfirmScreen.class.getDeclaredField("callback");
            callback.setAccessible(true);
            ((BooleanConsumer) callback.get(screen)).accept(true);
        } else if (screen instanceof TitleScreen && mc().level == null) openWorld();
    }

    static void quit() {
        mc().stop();
    }

    static void pauseScreen() {
        Platform.setScreen(new PauseScreen(true));
    }

    static void closeScreen() {
        Platform.setScreen(null);
    }

    static void openInventory() {
        Platform.setScreen(new InventoryScreen(mc().player));
    }

    static boolean wheelOpen() {
        return Platform.screen() instanceof EmoteWheelScreen;
    }

    static void hideHud(boolean hidden) {
        // dans ces versions, les captures gardent l'interface du jeu
    }

    static void lookAhead() {
        mc().player.setXRot(0f);
    }

    static void walk(boolean down) {
        mc().options.keyUp.setDown(down);
    }

    static void playerList(boolean down) {
        mc().options.keyPlayerList.setDown(down);
    }

    /** Touche de la roue, par le même chemin que le clavier. */
    static void pressEmoteKey(boolean down) {
        try {
            int key = Platform.KEY_A + Emotes.key() - 'A';
            // un paramètre de plus en 26.4 : répétition de la touche
            Constructor<?> c = KeyEvent.class.getConstructors()[0];
            for (Constructor<?> x : KeyEvent.class.getConstructors()) if (x.getParameterCount() > c.getParameterCount()) c = x;
            Object event = c.getParameterCount() == 4 ? c.newInstance(key, key, 0, false) : c.newInstance(key, key, 0);
            Method m = KeyboardHandler.class.getDeclaredMethod("keyPress", long.class, int.class, KeyEvent.class);
            m.setAccessible(true);
            m.invoke(mc().keyboardHandler, mc().getWindow().handle(), down ? 1 : 0, event);
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    static void shot(String file, Consumer<String> done) {
        Minecraft mc = mc();
        RenderTarget target;
        try {
            target = (RenderTarget) Minecraft.class.getMethod("getMainRenderTarget").invoke(mc);
        } catch (NoSuchMethodException e) {
            target = mc.gameRenderer.mainRenderTarget();
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
        Screenshot.grab(mc.gameDirectory, file, target, 1, c -> done.accept(c.getString()));
    }

    // ------------------------------------------------------------------ faux joueurs

    /** Tous les éléments d'apparence sont affichés (cape comprise), comme un joueur aux réglages d'origine. */
    private static final class FakePlayer extends RemotePlayer {
        FakePlayer(Minecraft mc, GameProfile profile) {
            super(mc.level, profile);
            entityData.set(DATA_PLAYER_MODE_CUSTOMISATION, (byte) 127);
        }
    }

    static void addPlayers() {
        try {
            spawn();
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    @SuppressWarnings("unchecked")
    private static void spawn() throws ReflectiveOperationException {
        Minecraft mc = mc();
        double side = -1.1;
        for (UUID id : new UUID[] {Tests.KNOWN, Tests.UNKNOWN}) {
            GameProfile profile = new GameProfile(id, id == Tests.KNOWN ? "Lina" : "Robin_07");
            PlayerInfo info = new PlayerInfo(profile, false);
            for (Field f : mc.getConnection().getClass().getDeclaredFields()) {
                f.setAccessible(true);
                Object v = f.get(mc.getConnection());
                if (v instanceof Map<?, ?> m && m.values().stream().anyMatch(x -> x instanceof PlayerInfo) && m.keySet().stream().allMatch(k -> k instanceof UUID)) ((Map<UUID, PlayerInfo>) m).put(id, info);
                else if (v instanceof Set<?> s && s.stream().anyMatch(x -> x instanceof PlayerInfo)) ((Set<PlayerInfo>) s).add(info);
            }
            RemotePlayer p = new FakePlayer(mc, profile);
            p.setId(id == Tests.KNOWN ? 900001 : 900002);
            // à moins de trois blocs devant le joueur
            float yaw = mc.player.getYRot();
            double a = Math.toRadians(yaw);
            place(p, mc.player.getX() - Math.sin(a) * 2.7 + Math.cos(a) * side, mc.player.getY(), mc.player.getZ() + Math.cos(a) * 2.7 + Math.sin(a) * side, yaw + 180f);
            mc.level.addEntity(p);
            side = 1.1;
        }
    }

    private static void place(AbstractClientPlayer p, double x, double y, double z, float yaw) {
        p.setPos(x, y, z);
        p.setYRot(yaw);
        p.setYHeadRot(yaw);
        p.setYBodyRot(yaw);
        p.setOldPosAndRot();
    }

    /** Tourne ce joueur, par rapport au joueur local. */
    static void turn(Object o, float offset) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
        place(p, p.getX(), p.getY(), p.getZ(), mc().player.getYRot() + offset);
    }

    static void move(Object o, double by) {
        AbstractClientPlayer p = (AbstractClientPlayer) o;
        place(p, p.getX() + by, p.getY(), p.getZ() + by, mc().player.getYRot() + 180f);
    }

    static void equip(Object armor, Object elytra) {
        ((AbstractClientPlayer) elytra).setItemSlot(EquipmentSlot.CHEST, new ItemStack(Items.ELYTRA));
        ((AbstractClientPlayer) armor).setItemSlot(EquipmentSlot.CHEST, new ItemStack(Items.DIAMOND_CHESTPLATE));
        ((AbstractClientPlayer) armor).setItemSlot(EquipmentSlot.LEGS, new ItemStack(Items.DIAMOND_LEGGINGS));
    }
}
