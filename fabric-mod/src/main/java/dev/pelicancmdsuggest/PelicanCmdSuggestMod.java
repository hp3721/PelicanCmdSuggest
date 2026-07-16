package dev.pelicancmdsuggest;

import net.fabricmc.api.ModInitializer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public final class PelicanCmdSuggestMod implements ModInitializer {
    public static final String MOD_ID = "pelicancmdsuggest";
    static final Logger LOGGER = LoggerFactory.getLogger(MOD_ID);

    @Override
    public void onInitialize() {
        LOGGER.info("Pelican command suggestion bridge initialized");
    }
}
