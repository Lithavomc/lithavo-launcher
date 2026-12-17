package lithavo.companion;

import com.google.gson.JsonElement;
import com.google.gson.JsonParser;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;

/** Petits outils de lecture, écrits pour Java 8 (Minecraft 1.16 et avant). */
final class Io {
    private Io() {
    }

    static JsonElement json(String text) {
        return new JsonParser().parse(text);
    }

    static String text(Path file) throws IOException {
        return new String(Files.readAllBytes(file), StandardCharsets.UTF_8);
    }

    /** Lit au plus `max` octets. */
    static String text(InputStream in, int max) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[8192];
        int n;
        while (out.size() < max && (n = in.read(part, 0, Math.min(part.length, max - out.size()))) > 0) out.write(part, 0, n);
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    /** Vingt premiers caractères de l'empreinte d'un texte. */
    static String digest(String algorithm, String text) {
        try {
            StringBuilder s = new StringBuilder();
            for (byte b : MessageDigest.getInstance(algorithm).digest(text.getBytes(StandardCharsets.UTF_8))) s.append(String.format("%02x", b & 255));
            return s.substring(0, 20);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static float clamp(float v, float min, float max) {
        return v < min ? min : Math.min(v, max);
    }
}
