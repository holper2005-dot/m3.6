plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.hollowwatch.game"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.hollowwatch.game"
        minSdk = 26
        targetSdk = 34
        versionCode = 3
        versionName = "0.3.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildTypes { release { isMinifyEnabled = false } }
    // The web game in /web is copied into the APK as assets/www at build time.
    sourceSets.getByName("main").assets.srcDir(layout.buildDirectory.dir("generated/webassets"))
}

dependencies {
    implementation("androidx.webkit:webkit:1.11.0")
}

val copyWebAssets by tasks.registering(Copy::class) {
    from("${rootProject.projectDir}/../web")
    into(layout.buildDirectory.dir("generated/webassets/www"))
}
tasks.configureEach {
    if (name.startsWith("merge") && name.endsWith("Assets")) dependsOn(copyWebAssets)
}
