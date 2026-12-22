package dev.pelicancmdsuggest;

import com.mojang.brigadier.CommandDispatcher;

public interface DispatcherAccess {
    CommandDispatcher<Object> pelican$getDispatcher();
}
