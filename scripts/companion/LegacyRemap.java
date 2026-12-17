import java.io.BufferedReader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import net.fabricmc.tinyremapper.IMappingProvider;
import net.fabricmc.tinyremapper.OutputConsumerPath;
import net.fabricmc.tinyremapper.TinyRemapper;

/**
 * Jeu officiel (noms brouillés) → noms « SRG » de MCP, pour compiler le mod des anciennes versions (1.7.10 à 1.12.2).
 * Le jar obtenu sert seulement à la compilation, sur ce PC : il n'est jamais distribué.
 * Arguments : jar du jeu, jar à écrire, joined.srg, jar de Forge (« universal », traduit avec le jeu).
 */
public final class LegacyRemap {
    public static void main(String[] a) throws Exception {
        Path in = Paths.get(a[0]), out = Paths.get(a[1]), srg = Paths.get(a[2]), forge = Paths.get(a[3]);
        IMappingProvider maps = acceptor -> {
            try (BufferedReader r = Files.newBufferedReader(srg)) {
                for (String l; (l = r.readLine()) != null; ) {
                    String[] p = l.trim().split(" ");
                    if (p[0].equals("CL:")) acceptor.acceptClass(p[1], p[2]);
                    else if (p[0].equals("FD:")) {
                        int i = p[1].lastIndexOf('/');
                        acceptor.acceptField(new IMappingProvider.Member(p[1].substring(0, i), p[1].substring(i + 1), null), p[2].substring(p[2].lastIndexOf('/') + 1));
                    } else if (p[0].equals("MD:")) {
                        int i = p[1].lastIndexOf('/');
                        acceptor.acceptMethod(new IMappingProvider.Member(p[1].substring(0, i), p[1].substring(i + 1), p[2]), p[3].substring(p[3].lastIndexOf('/') + 1));
                    }
                }
            } catch (java.io.IOException e) {
                throw new IllegalStateException(e);
            }
        };
        Files.deleteIfExists(out);
        TinyRemapper remapper = TinyRemapper.newRemapper().withMappings(maps).ignoreConflicts(true).ignoreFieldDesc(true).rebuildSourceFilenames(false).build();
        try (OutputConsumerPath consumer = new OutputConsumerPath.Builder(out).build()) {
            remapper.readInputs(in, forge);
            remapper.apply(consumer);
        } finally {
            remapper.finish();
        }
    }
}
