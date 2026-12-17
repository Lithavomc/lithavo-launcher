//#if MC >= 12102
package lithavo.companion;

import net.minecraft.client.player.AbstractClientPlayer;
//#if MC >= 12109
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
import net.minecraft.core.ClientAsset;
import net.minecraft.world.entity.player.PlayerSkin;
//#else
import net.minecraft.client.renderer.entity.state.PlayerRenderState;
import net.minecraft.client.resources.PlayerSkin;
//#endif
//#if MC >= 12111
import net.minecraft.resources.Identifier;
//#else
import net.minecraft.resources.ResourceLocation;
//#endif

/**
 * Tenue et posture d'un joueur, jointes à l'état que le jeu prépare avant de le dessiner : depuis la 1.21.2, le dessin ne
 * voit plus le joueur lui-même.
 */
public interface Worn {
    Look lithavo$look();

    Emotes.Posture lithavo$posture();

    void lithavo$wear(Look look, Emotes.Posture posture);

    /** À chaque image : l'état est réutilisé par le jeu, il est donc toujours réécrit. */
//#if MC >= 12109
    static void prepare(Object entity, AvatarRenderState state) {
//#else
    static void prepare(Object entity, PlayerRenderState state) {
//#endif
        AbstractClientPlayer player = entity instanceof AbstractClientPlayer ? (AbstractClientPlayer) entity : null;
        Look look = player == null ? null : Looks.of(player);
        ((Worn) state).lithavo$wear(look, player == null ? null : Emotes.posture(player));
        if (look == null || look.cape == null) return;
        // la cape Lithavo prend la place de l'officielle ; des élytres gardent leur apparence d'origine
        PlayerSkin s = state.skin;
//#if MC >= 12109
//#if MC >= 12111
        Identifier plain = (Identifier) Platform.id("minecraft:textures/entity/equipment/wings/elytra.png");
        Identifier id = (Identifier) look.capeId();
//#else
        ResourceLocation plain = (ResourceLocation) Platform.id("minecraft:textures/entity/equipment/wings/elytra.png");
        ResourceLocation id = (ResourceLocation) look.capeId();
//#endif
        ClientAsset.Texture elytra = s.elytra() != null ? s.elytra() : s.cape() != null ? s.cape() : new ClientAsset.ResourceTexture(plain, plain);
        state.skin = new PlayerSkin(s.body(), new ClientAsset.ResourceTexture(id, id), elytra, s.model(), s.secure());
//#else
        ResourceLocation elytra = s.elytraTexture() != null ? s.elytraTexture() : s.capeTexture() != null ? s.capeTexture() : (ResourceLocation) Platform.id("minecraft:textures/entity/equipment/wings/elytra.png");
        state.skin = new PlayerSkin(s.texture(), s.textureUrl(), (ResourceLocation) look.capeId(), elytra, s.model(), s.secure());
//#endif
    }
}
//#endif
