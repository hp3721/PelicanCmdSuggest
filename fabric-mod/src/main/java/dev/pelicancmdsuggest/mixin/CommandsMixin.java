package dev.pelicancmdsuggest.mixin;

import com.mojang.brigadier.CommandDispatcher;
import dev.pelicancmdsuggest.DispatcherAccess;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Unique;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.ModifyArg;

// Since 26.4 Commands splits the original tree into parse and suggestion boxes.
// Keep the console dispatcher on its owning Commands instance across reloads.
@Mixin(targets = "net.minecraft.commands.Commands", remap = false)
abstract class CommandsMixin implements DispatcherAccess {
    @Unique private CommandDispatcher<Object> pelican$dispatcher;

    @ModifyArg(method = "<init>", at = @At(value = "INVOKE",
        target = "Lnet/minecraft/commands/SuggestionBox;fromFullTree(Lcom/mojang/brigadier/CommandDispatcher;)Lnet/minecraft/commands/SuggestionBox;"))
    private CommandDispatcher<Object> pelican$capture(CommandDispatcher<Object> tree) {
        return pelican$dispatcher = tree;
    }

    public CommandDispatcher<Object> pelican$getDispatcher() {
        return pelican$dispatcher;
    }
}
