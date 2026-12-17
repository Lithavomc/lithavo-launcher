import net.fabricmc.tinyremapper.IMappingProvider;
import net.fabricmc.tinyremapper.OutputConsumerPath;
import net.fabricmc.tinyremapper.TinyRemapper;
import net.fabricmc.tinyremapper.extension.mixin.MixinExtension;

import java.io.BufferedReader;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.Map;

/**
 * Traduit un jar compilé avec les noms officiels vers les noms « SRG » utilisés par Forge jusqu'à la 1.20.4, annotations
 * Mixin comprises. Outil de fabrication, lancé par companion-pack.mjs :
 * java -cp tiny-remapper… SrgRemap.java entrée.jar sortie.jar minecraft-named.jar mappings.tiny joined.tsrg classes(srg|named)
 */
public final class SrgRemap {
    public static void main(String[] a) throws Exception {
        Path in = Paths.get(a[0]), out = Paths.get(a[1]), game = Paths.get(a[2]);
        boolean srgClasses = a[5].equals("srg");
        // tsrg : noms brouillés → SRG
        Map<String, String> classes = new HashMap<>(), fields = new HashMap<>(), methods = new HashMap<>();
        // membres traduits par Forge (clé comme dans « methods ») et déjà vus dans les correspondances officielles
        java.util.Set<String> seen = new java.util.HashSet<>();
        try (BufferedReader r = Files.newBufferedReader(Paths.get(a[4]))) {
            String line, owner = null;
            while ((line = r.readLine()) != null) {
                if (line.isBlank() || line.startsWith("tsrg2") || line.startsWith("\t\t") || line.startsWith("#")) continue;
                String[] p = line.strip().split(" ");
                if (!line.startsWith("\t")) {
                    owner = p[0];
                    classes.put(p[0], p[1]);
                } else if (p[1].startsWith("(")) methods.put(owner + "." + p[0] + p[1], p[2]);
                else fields.put(owner + "." + p[0], p[1]);
            }
        }
        // tiny : brouillé, intermediary, noms officiels
        Map<String, String> named = new HashMap<>();
        java.util.List<String> lines = Files.readAllLines(Paths.get(a[3]));
        String[] head = lines.get(0).split("\t");
        int obf = -1, nam = -1;
        for (int i = 3; i < head.length; i++) {
            if (head[i].equals("official")) obf = i - 3;
            if (head[i].equals("named")) nam = i - 3;
        }
        for (String l : lines) if (l.startsWith("c\t")) {
            String[] p = l.split("\t", -1);
            named.put(p[1 + obf], p[1 + nam]);
        }
        int[] missing = new int[1];
        final int o = obf, n = nam;
        IMappingProvider provider = acceptor -> {
            String ownerObf = null, ownerNamed = null;
            for (String l : lines) {
                String[] p = l.split("\t", -1);
                if (l.startsWith("c\t")) {
                    ownerObf = p[1 + o];
                    ownerNamed = p[1 + n];
                    String srg = classes.get(ownerObf);
                    if (srgClasses && srg != null) acceptor.acceptClass(ownerNamed, srg);
                } else if (l.startsWith("\tm\t")) {
                    seen.add(ownerObf + "." + p[3 + o] + p[2]);
                    String srg = methods.get(ownerObf + "." + p[3 + o] + p[2]);
                    if (srg == null) missing[0]++;
                    else acceptor.acceptMethod(new IMappingProvider.Member(ownerNamed, p[3 + n], desc(p[2], named)), srg);
                } else if (l.startsWith("\tf\t")) {
                    String srg = fields.get(ownerObf + "." + p[3 + o]);
                    if (srg == null) missing[0]++;
                    else acceptor.acceptField(new IMappingProvider.Member(ownerNamed, p[3 + n], desc(p[2], named)), srg);
                }
            }
            // méthodes que Mojang ne brouille pas (absentes des correspondances officielles), mais que Forge renomme
            for (Map.Entry<String, String> e : methods.entrySet()) {
                if (seen.contains(e.getKey())) continue;
                int dot = e.getKey().lastIndexOf('.', e.getKey().indexOf('(')), par = e.getKey().indexOf('(');
                String owner = e.getKey().substring(0, dot), name = e.getKey().substring(dot + 1, par);
                if (!name.equals(e.getValue()) && !name.startsWith("<")) acceptor.acceptMethod(new IMappingProvider.Member(named.getOrDefault(owner, owner), name, desc(e.getKey().substring(par), named)), e.getValue());
            }
        };
        TinyRemapper remapper = TinyRemapper.newRemapper().withMappings(provider).extension(new MixinExtension()).ignoreConflicts(true).build();
        Files.deleteIfExists(out);
        try (OutputConsumerPath consumer = new OutputConsumerPath.Builder(out).build()) {
            consumer.addNonClassFiles(in);
            remapper.readClassPath(game);
            for (int i = 6; i < a.length; i++) remapper.readClassPath(Paths.get(a[i]));
            remapper.readInputs(in);
            remapper.apply(consumer);
        } finally {
            remapper.finish();
        }
        System.out.println("SRG : " + methods.size() + " méthodes, " + fields.size() + " champs (" + missing[0] + " sans équivalent)");
    }

    private static String desc(String d, Map<String, String> named) {
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < d.length(); i++) {
            char c = d.charAt(i);
            s.append(c);
            if (c != 'L') continue;
            int e = d.indexOf(';', i);
            String k = d.substring(i + 1, e);
            s.append(named.getOrDefault(k, k)).append(';');
            i = e;
        }
        return s.toString();
    }
}
