package dev.pelicancmdsuggest.mixin;

import dev.pelicancmdsuggest.PelicanCmdSuggestMod;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(targets = "net.minecraft.server.MinecraftServer", remap = false)
abstract class ServerMixin {
    @Inject(method = "<init>", at = @At("RETURN"))
    private void pelican$attach(CallbackInfo ci) {
        PelicanCmdSuggestMod.attach(this);
    }
}
