package dev.pelicancmdsuggest.mixin;

import dev.pelicancmdsuggest.SuggestionDecoder;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.socket.SocketChannel;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

//? if mcp {
/*@Mixin(targets = "net.minecraft.network.NetworkManager", remap = false)
*///?} else if named {
@Mixin(targets = "net.minecraft.network.Connection", remap = false)
//?} else if >=1.14 {
/*@Mixin(targets = "net.minecraft.class_2535", remap = false)
*///?} else {
/*@Mixin(targets = "net.minecraft.unmapped.C_05587068", remap = false)
*///?}
abstract class ConnectionMixin {
    @Inject(method = "channelActive", at = @At("HEAD"))
    private void pelican$install(ChannelHandlerContext ctx, CallbackInfo ci) {
        if (ctx.channel() instanceof SocketChannel && ctx.channel().parent() != null) {
            ctx.pipeline().addFirst("pelican_suggestions", new SuggestionDecoder());
        }
    }
}
