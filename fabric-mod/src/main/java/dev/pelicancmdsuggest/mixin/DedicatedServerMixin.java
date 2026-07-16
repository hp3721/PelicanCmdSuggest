package dev.pelicancmdsuggest.mixin;

import dev.pelicancmdsuggest.PelicanCmdSuggestMod;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.server.dedicated.DedicatedServer;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(DedicatedServer.class)
public abstract class DedicatedServerMixin {
    @Inject(method = "handleConsoleInput", at = @At("HEAD"), cancellable = true)
    private void pelicanCmdSuggest$consumeRequest(
        String input,
        CommandSourceStack source,
        CallbackInfo callback
    ) {
        if (PelicanCmdSuggestMod.handleConsoleInput((DedicatedServer) (Object) this, source, input)) {
            callback.cancel();
        }
    }
}
