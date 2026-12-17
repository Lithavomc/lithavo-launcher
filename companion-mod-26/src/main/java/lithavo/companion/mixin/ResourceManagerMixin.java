package lithavo.companion.mixin;

import lithavo.companion.CompanionPack;
import net.minecraft.server.packs.PackResources;
import net.minecraft.server.packs.resources.ReloadableResourceManager;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.ModifyVariable;

import java.util.List;

/** Police du badge et textures des cosmétiques, ajoutées aux ressources à chaque chargement (dossier sans aucune donnée de monde). */
@Mixin(ReloadableResourceManager.class)
public abstract class ResourceManagerMixin {
    @ModifyVariable(method = "createReload(Ljava/util/concurrent/Executor;Ljava/util/concurrent/Executor;Ljava/util/concurrent/CompletableFuture;Ljava/util/List;)Lnet/minecraft/server/packs/resources/ReloadInstance;", at = @At("HEAD"), argsOnly = true)
    private List<PackResources> lithavo$pack(List<PackResources> packs) {
        return CompanionPack.add(packs);
    }
}
