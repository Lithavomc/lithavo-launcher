package lithavo.companion.mixin;

import lithavo.companion.CompanionPack;
//#if MC >= 11600
import net.minecraft.server.packs.PackResources;
//#else
import net.minecraft.server.packs.Pack;
//#endif
//#if MC >= 11802
import net.minecraft.server.packs.resources.ReloadableResourceManager;
//#else
import net.minecraft.server.packs.resources.SimpleReloadableResourceManager;
//#endif
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.ModifyVariable;

import java.util.List;

/** Police du badge et textures des cosmétiques, ajoutées aux ressources à chaque chargement (dossier sans aucune donnée de monde). */
//#if MC >= 11802
@Mixin(ReloadableResourceManager.class)
//#else
@Mixin(SimpleReloadableResourceManager.class)
//#endif
public abstract class ResourceManagerMixin {
//#if MC >= 11700
    @ModifyVariable(method = "createReload(Ljava/util/concurrent/Executor;Ljava/util/concurrent/Executor;Ljava/util/concurrent/CompletableFuture;Ljava/util/List;)Lnet/minecraft/server/packs/resources/ReloadInstance;", at = @At("HEAD"), argsOnly = true)
//#else
    @ModifyVariable(method = "createFullReload(Ljava/util/concurrent/Executor;Ljava/util/concurrent/Executor;Ljava/util/concurrent/CompletableFuture;Ljava/util/List;)Lnet/minecraft/server/packs/resources/ReloadInstance;", at = @At("HEAD"), argsOnly = true)
//#endif
//#if MC >= 11600
    private List<PackResources> lithavo$pack(List<PackResources> packs) {
//#else
    private List<Pack> lithavo$pack(List<Pack> packs) {
//#endif
        return CompanionPack.add(packs);
    }
}
