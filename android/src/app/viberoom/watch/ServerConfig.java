package app.viberoom.watch;

/**
 * Default server address used on first launch.
 * The release build script regenerates this value from DEFAULT_SERVER_URL
 * in android/build_apk.sh; this copy is only a fallback for IDE builds.
 */
public final class ServerConfig {
    public static final String DEFAULT_SERVER_URL = "http://10.0.2.2:3000";

    private ServerConfig() {}
}
