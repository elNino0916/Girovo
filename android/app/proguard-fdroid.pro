# The F-Droid build only: LiteRT-LM goes in without Play's AI pack delivery
# (build.gradle). Its AiPackModelProvider classes name Play Core and Play
# services; Girovo loads the model from its own file and never uses them.
-dontwarn com.google.android.play.**
-dontwarn com.google.android.gms.**
