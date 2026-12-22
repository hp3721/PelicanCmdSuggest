import java.net.URI
import java.security.MessageDigest
import java.util.zip.ZipFile

stonecutter active "26.4.1"

// Compile the suggestion adapter against the first release of the new API.
// The server and its libraries are never packaged with the mod.
val apiJar = layout.buildDirectory.file("minecraft/server-26.4.jar")
tasks.register("suggestionApi") {
    val hash = "61082a6d523bb729ae1e775a0c3c74bdee576c27"
    inputs.property("server", hash)
    outputs.file(apiJar)
    doLast {
        val bundle = temporaryDir.resolve("bundle.jar")
        val url = URI("https://piston-data.mojang.com/v1/objects/$hash/server.jar")
        url.toURL().openStream().use { input -> bundle.outputStream().use { input.copyTo(it) } }
        val digest = MessageDigest.getInstance("SHA-1").digest(bundle.readBytes())
        check(java.util.HexFormat.of().formatHex(digest) == hash) { "Server checksum mismatch" }
        ZipFile(bundle).use { zip ->
            zip.getInputStream(zip.getEntry("META-INF/versions/26.4/server-26.4.jar")).use { input ->
                apiJar.get().asFile.outputStream().use { input.copyTo(it) }
            }
        }
    }
}
