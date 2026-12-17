package lithavo.companion;

import net.minecraft.client.entity.AbstractClientPlayer;
import net.minecraft.client.gui.FontRenderer;
import net.minecraft.client.model.ModelBiped;
import net.minecraft.client.renderer.entity.RenderManager;
import net.minecraft.client.renderer.entity.RenderPlayer;
import net.minecraft.entity.EntityLivingBase;
import net.minecraft.entity.player.EntityPlayer;
import net.minecraft.util.ResourceLocation;
import net.minecraftforge.client.event.RenderLivingEvent;
import net.minecraftforge.client.event.RenderPlayerEvent;
import org.lwjgl.input.Keyboard;
import org.lwjgl.opengl.GL11;
//#if MC >= 10800
import com.mojang.authlib.minecraft.MinecraftProfileTexture;
import net.minecraft.client.model.ModelPlayer;
import net.minecraft.client.renderer.entity.layers.LayerBipedArmor;
import net.minecraft.client.renderer.entity.layers.LayerRenderer;
import net.minecraftforge.fml.common.eventhandler.EventPriority;
import net.minecraftforge.fml.common.eventhandler.SubscribeEvent;
import net.minecraftforge.fml.common.gameevent.InputEvent;
import net.minecraftforge.fml.common.gameevent.TickEvent;
//#else
import cpw.mods.fml.common.eventhandler.EventPriority;
import cpw.mods.fml.common.eventhandler.SubscribeEvent;
import cpw.mods.fml.common.gameevent.InputEvent;
import cpw.mods.fml.common.gameevent.TickEvent;
//#endif

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Branchements sur le jeu, uniquement par les événements de Forge (aucune classe du jeu n'est modifiée). */
public final class Hooks {
    private boolean installed;
    private boolean broken;
    private boolean capeHidden;
    private Object officialCape;
    private boolean tagLifted;

    // ------------------------------------------------------------------ ticks et clavier

    @SubscribeEvent
    public void tick(TickEvent.ClientTickEvent e) {
        if (e.phase != TickEvent.Phase.END) return;
        if (!installed && Platform.mc().field_71456_v != null) { // ingameGUI
            installed = true;
            try {
                install();
            } catch (Throwable t) {
                broken = true;
                LithavoCompanion.LOG.warn("[Lithavo] cosmétiques et émotes indisponibles", t);
            }
        }
        LithavoCompanion.tick();
    }

    /** Touche de la roue ; l'événement n'est envoyé que hors des menus. */
    @SubscribeEvent
    public void key(InputEvent.KeyInputEvent e) {
        key(Keyboard.getEventKey(), Keyboard.getEventKeyState());
    }

    static void key(int key, boolean down) {
        if (Platform.ascii(key) != Emotes.key()) return;
        Emotes.onKey(down, down && !Keyboard.isRepeatEvent(), held(Keyboard.KEY_LSHIFT, Keyboard.KEY_RSHIFT, Keyboard.KEY_LCONTROL, Keyboard.KEY_RCONTROL, Keyboard.KEY_LMENU, Keyboard.KEY_RMENU));
    }

    private static boolean held(int... keys) {
        for (int k : keys) if (Keyboard.isKeyDown(k)) return true;
        return false;
    }

    // ------------------------------------------------------------------ modèles et couche de rendu

    private static void swap(Object owner, String name, boolean main) throws ReflectiveOperationException {
        Field f = Models.field(owner.getClass(), name);
        Object m = f.get(owner);
        // modèle d'un autre mod : il garde la main (les cosmétiques s'affichent, les émotes n'animent pas le corps)
        if (m != null && m.getClass() == ModelBiped.class) f.set(owner, new Models.Biped((ModelBiped) m, main));
    }

    @SuppressWarnings("unchecked")
    private static void install() throws ReflectiveOperationException {
//#if MC >= 10800
        RenderManager manager = Platform.mc().func_175598_ae();
        for (RenderPlayer r : ((Map<String, RenderPlayer>) Models.field(RenderManager.class, "field_178636_l").get(manager)).values()) { // skinMap
            Field main = Models.field(r.getClass(), "field_77045_g"); // mainModel
            Object m = main.get(r);
            if (m != null && m.getClass() == ModelPlayer.class) main.set(r, new Models.Player((ModelPlayer) m));
            List<Object> layers = (List<Object>) Models.field(r.getClass(), "field_177097_h").get(r); // layerRenderers
            for (Object layer : layers) {
                if (!(layer instanceof LayerBipedArmor)) continue;
                swap(layer, "field_177189_c", false); // modelLeggings
                swap(layer, "field_177186_d", false); // modelArmor
            }
            layers.add(new Layer(r));
        }
        TabList.install();
//#else
        RenderPlayer r = (RenderPlayer) ((Map<Class<?>, Object>) Models.field(RenderManager.class, "field_78729_o").get(RenderManager.field_78727_a)).get(EntityPlayer.class); // entityRenderMap
        Object before = Models.field(r.getClass(), "field_77109_a").get(r); // modelBipedMain
        swap(r, "field_77109_a", true);
        Field main = Models.field(r.getClass(), "field_77045_g");
        if (main.get(r) == before) main.set(r, Models.field(r.getClass(), "field_77109_a").get(r));
        swap(r, "field_77108_b", false); // modelArmorChestplate
        swap(r, "field_77111_i", false); // modelArmor
//#endif
    }

//#if MC >= 10800
    /** Cosmétiques, dessinés après le joueur. */
    @SuppressWarnings("rawtypes")
    private static final class Layer implements LayerRenderer {
        private final RenderPlayer renderer;

        Layer(RenderPlayer renderer) {
            this.renderer = renderer;
        }

        /** doRenderLayer */
        @Override
        public void func_177141_a(EntityLivingBase p, float limbSwing, float limbSwingAmount, float partial, float age, float yaw, float pitch, float scale) {
            Object m = renderer.func_177087_b(); // getMainModel
            if (m instanceof ModelBiped && p instanceof EntityPlayer) Cosmetics.render((EntityPlayer) p, (ModelBiped) m, age, partial);
        }

        /** shouldCombineTextures */
        @Override
        public boolean func_177142_b() {
            return false;
        }
    }
//#else
    @SubscribeEvent
    public void specials(RenderPlayerEvent.Specials.Post e) {
        if (broken) return;
        try {
            Cosmetics.render(e.entityPlayer, (ModelBiped) Models.field(e.renderer.getClass(), "field_77109_a").get(e.renderer), e.entityPlayer.field_70173_aa + e.partialRenderTick, e.partialRenderTick); // ticksExisted
        } catch (ReflectiveOperationException ex) {
            broken = true;
        }
    }
//#endif

    private static EntityPlayer player(RenderPlayerEvent e) {
//#if MC >= 10900
        return e.getEntityPlayer();
//#else
        return e.entityPlayer;
//#endif
    }

    @SubscribeEvent(priority = EventPriority.LOWEST)
    public void before(RenderPlayerEvent.Pre e) {
        EntityPlayer p = player(e);
        Models.rooted = false;
        Models.posture = broken ? null : Emotes.posture(p);
        Look look = broken ? null : Looks.of(p);
        capeHidden = false;
        if (look != null && look.cape != null && !Cosmetics.elytra(p)) {
            officialCape = cape(p, null, false);
            capeHidden = true;
        }
    }

    @SubscribeEvent(priority = EventPriority.HIGHEST)
    public void after(RenderPlayerEvent.Post e) {
        Models.posture = null;
        if (!capeHidden) return;
        capeHidden = false;
        cape(player(e), officialCape, true);
    }

    /** Retire ou remet la cape officielle (texture connue du jeu pour ce joueur) ; renvoie l'ancienne. */
    @SuppressWarnings("unchecked")
    private Object cape(EntityPlayer p, Object value, boolean restore) {
        if (!(p instanceof AbstractClientPlayer)) return null;
        try {
//#if MC >= 10800
            Method m = AbstractClientPlayer.class.getDeclaredMethod("func_175155_b"); // getPlayerInfo
            m.setAccessible(true);
            Object info = m.invoke(p);
            if (info == null) return null;
//#if MC >= 10900
            Map<MinecraftProfileTexture.Type, ResourceLocation> map = (Map<MinecraftProfileTexture.Type, ResourceLocation>) Models.field(info.getClass(), "field_187107_a").get(info); // playerTextures
            if (!restore) return map.remove(MinecraftProfileTexture.Type.CAPE);
            if (value != null && !map.containsKey(MinecraftProfileTexture.Type.CAPE)) map.put(MinecraftProfileTexture.Type.CAPE, (ResourceLocation) value);
            return null;
//#else
            Field f = Models.field(info.getClass(), "field_178862_f"); // locationCape
            Object old = f.get(info);
            if (!restore) f.set(info, null);
            else if (value != null && old == null) f.set(info, value);
            return old;
//#endif
//#else
            Field f = Models.field(AbstractClientPlayer.class, "field_110313_e"); // locationCape
            Object old = f.get(p);
            if (!restore) f.set(p, null);
            else if (value != null && old == null) f.set(p, value);
            return old;
//#endif
        } catch (ReflectiveOperationException e) {
            if (!broken) LithavoCompanion.LOG.warn("[Lithavo] cape officielle non remplacée", e);
            return null;
        }
    }

    // ------------------------------------------------------------------ pseudo au-dessus de la tête

    @SubscribeEvent(priority = EventPriority.LOWEST)
    public void nameBefore(RenderLivingEvent.Specials.Pre e) {
//#if MC >= 10900
        EntityLivingBase p = e.getEntity();
//#else
        EntityLivingBase p = e.entity;
//#endif
        tagLifted = p instanceof EntityPlayer;
        if (!tagLifted) return;
        // pseudo remonté au-dessus d'un chapeau haut ou d'une auréole, pour rester lisible
        Look look = Looks.of(p);
        GL11.glPushMatrix();
        if (look != null) GL11.glTranslatef(0f, look.nameLift(Cosmetics.helmet((EntityPlayer) p)), 0f);
    }

    @SubscribeEvent(priority = EventPriority.HIGHEST)
    public void nameAfter(RenderLivingEvent.Specials.Post e) {
        if (!tagLifted) return;
        tagLifted = false;
        try {
//#if MC >= 10900
            if (BadgeClient.has(Platform.uuid(e.getEntity()))) badge((EntityPlayer) e.getEntity(), e.getRenderer(), e.getX(), e.getY(), e.getZ());
//#else
            if (BadgeClient.has(Platform.uuid(e.entity))) badge((EntityPlayer) e.entity, e.renderer, e.x, e.y, e.z);
//#endif
        } catch (Throwable t) {
            if (!broken) LithavoCompanion.LOG.warn("[Lithavo] badge désactivé au-dessus des têtes", t);
            broken = true;
        } finally {
            GL11.glPopMatrix();
        }
    }

    private static Method canRenderName;

    /** Logo devant le pseudo, là où le jeu vient de l'écrire. */
    private static void badge(EntityPlayer p, Object renderer, double x, double y, double z) throws ReflectiveOperationException {
        if (canRenderName == null) {
            for (Class<?> c = renderer.getClass(); c != null && canRenderName == null; c = c.getSuperclass())
                for (Method m : c.getDeclaredMethods())
                    if ((m.getName().equals("func_177070_b") || m.getName().equals("func_110813_b")) && m.getParameterTypes()[0] == EntityLivingBase.class) canRenderName = m;
            if (canRenderName == null) throw new NoSuchMethodException("canRenderName");
            canRenderName.setAccessible(true);
        }
        if (!(Boolean) canRenderName.invoke(renderer, p)) return;
        boolean sneaking = p.func_70093_af();
        double[] a = Platform.position(p), b = Platform.position(Platform.me());
        double dist = (a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2]);
        double range = sneaking ? 32 : 64;
        if (dist >= range * range || !Textures.load(Textures.BADGE)) return;
        FontRenderer font = Platform.mc().field_71466_p;
        float left = -font.func_78256_a(p.func_145748_c_().func_150254_d()) / 2f - 1f; // getDisplayName().getFormattedText()
//#if MC >= 10800
        RenderManager view = Platform.mc().func_175598_ae();
//#else
        RenderManager view = RenderManager.field_78727_a;
//#endif
//#if MC >= 10900
        float scale = 0.025f;
        double up = p.field_70131_O + 0.5 - (sneaking ? 0.25 : 0); // height
        float tilt = Platform.camera() == Platform.FRONT ? -1f : 1f;
//#else
        float scale = 0.02666667f;
        double up = p.field_70131_O + 0.5;
        float tilt = 1f;
//#endif
        if (dist < 100 && p.func_96123_co().func_96539_a(2) != null) up += font.field_78288_b * 1.15 * scale; // score affiché sous le pseudo
        GL11.glPushMatrix();
        GL11.glPushAttrib(GL11.GL_ENABLE_BIT | GL11.GL_COLOR_BUFFER_BIT | GL11.GL_CURRENT_BIT | GL11.GL_DEPTH_BUFFER_BIT);
        try {
            GL11.glTranslated(x, y + up, z);
            GL11.glRotatef(-view.field_78735_i, 0f, 1f, 0f); // playerViewY
            GL11.glRotatef(tilt * view.field_78732_j, 1f, 0f, 0f); // playerViewX
            GL11.glScalef(-scale, -scale, scale);
//#if MC < 10900
            if (sneaking) GL11.glTranslatef(0f, 9.374999f, 0f);
//#endif
            GL11.glDisable(GL11.GL_LIGHTING);
            GL11.glDisable(GL11.GL_CULL_FACE);
            GL11.glEnable(GL11.GL_BLEND);
            GL11.glBlendFunc(GL11.GL_SRC_ALPHA, GL11.GL_ONE_MINUS_SRC_ALPHA);
            GL11.glDepthMask(false);
            // fond du pseudo, prolongé sous le logo
            GL11.glDisable(GL11.GL_TEXTURE_2D);
            GL11.glColor4f(0f, 0f, 0f, 0.25f);
            quad(left - 12f, -1f, left, 8f);
            GL11.glEnable(GL11.GL_TEXTURE_2D);
            Textures.bind(Textures.BADGE);
            GL11.glColor4f(1f, 1f, 1f, 1f);
            GL11.glDepthMask(true);
            GL11.glTranslatef(0f, 0f, -0.01f);
            badgeQuad(Platform.uuid(p), left - 11f, -1f, left - 2f, 8f);
        } finally {
            GL11.glPopAttrib();
            GL11.glPopMatrix();
        }
    }

    static void quad(float x0, float y0, float x1, float y1) {
        quad(x0, y0, x1, y1, 0f, 1f);
    }

    /** Badge d'un joueur : l'image en contient quatre côte à côte (logo, admin, partenaire, bêta-testeur). */
    static void badgeQuad(UUID id, float x0, float y0, float x1, float y1) {
        int i = BadgeClient.glyphIndex(id);
        quad(x0, y0, x1, y1, i / 4f, (i + 1) / 4f);
    }

    static void quad(float x0, float y0, float x1, float y1, float u0, float u1) {
        GL11.glBegin(GL11.GL_QUADS);
        GL11.glTexCoord2f(u0, 0f);
        GL11.glVertex2f(x0, y0);
        GL11.glTexCoord2f(u0, 1f);
        GL11.glVertex2f(x0, y1);
        GL11.glTexCoord2f(u1, 1f);
        GL11.glVertex2f(x1, y1);
        GL11.glTexCoord2f(u1, 0f);
        GL11.glVertex2f(x1, y0);
        GL11.glEnd();
    }
}
