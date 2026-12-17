package lithavo.companion;

import net.minecraft.client.player.AbstractClientPlayer;
import net.minecraft.client.renderer.entity.state.AvatarRenderState;
import net.minecraft.core.ClientAsset;
import net.minecraft.resources.Identifier;
import net.minecraft.world.entity.player.PlayerSkin;

/**
 * Tenue et posture d'un joueur, jointes à l'état que le jeu prépare avant de le dessiner (AvatarRenderState) : en 26.x,
 * le dessin ne voit plus le joueur lui-même.
 */
public interface Worn {
    Identifier DEFAULT_ELYTRA = Identifier.withDefaultNamespace("textures/entity/equipment/wings/elytra.png");

    Look lithavo$look();

    Emotes.Posture lithavo$posture();

    void lithavo$wear(Look look, Emotes.Posture posture);

    /** À chaque image : l'état est réutilisé par le jeu, il est donc toujours réécrit. */
    static void prepare(Object entity, AvatarRenderState state) {
        AbstractClientPlayer player = entity instanceof AbstractClientPlayer p ? p : null;
        Look look = player == null ? null : Looks.of(player);
        ((Worn) state).lithavo$wear(look, player == null ? null : Emotes.posture(player));
        if (look == null || look.cape == null) return;
        // la cape Lithavo prend la place de l'officielle ; des élytres gardent leur apparence d'origine
        PlayerSkin s = state.skin;
        Identifier id = (Identifier) look.capeId();
        ClientAsset.Texture elytra = s.elytra() != null ? s.elytra() : s.cape() != null ? s.cape() : new ClientAsset.ResourceTexture(DEFAULT_ELYTRA, DEFAULT_ELYTRA);
        state.skin = new PlayerSkin(s.body(), new ClientAsset.ResourceTexture(id, id), elytra, s.model(), s.secure());
    }
}
