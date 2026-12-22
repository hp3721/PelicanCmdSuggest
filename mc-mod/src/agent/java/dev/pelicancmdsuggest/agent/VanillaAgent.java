package dev.pelicancmdsuggest.agent;

import java.io.InputStream;
import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.net.URL;
import java.net.URLClassLoader;
import java.security.ProtectionDomain;
import java.util.Properties;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.Label;
import org.objectweb.asm.MethodVisitor;
import static org.objectweb.asm.Opcodes.*;

/** Vanilla's bundler keeps game libraries out of the system class loader. */
public final class VanillaAgent implements ClassFileTransformer {
    private static final String SERVER = "net/minecraft/server/MinecraftServer";
    private static final String COMMANDS = "net/minecraft/commands/Commands";
    private static final String SINGLE = "(Ljava/lang/Object;)V";
    private static final String PAIR = "(Ljava/lang/Object;Ljava/lang/Object;)V";
    private static final String HOOK = "pelican$suggestions";

    // Only JDK types cross the boundary between the system and game loaders.
    public static volatile MethodHandle attach, install, capture;
    private final String connection;
    private final boolean commands;
    private ClassLoader game;

    private VanillaAgent(Properties properties) {
        connection = properties.getProperty("connection");
        commands = Boolean.parseBoolean(properties.getProperty("commands"));
        if (connection == null || connection.isEmpty()) throw new IllegalArgumentException("Missing connection class");
    }

    public static void premain(String args, Instrumentation instrumentation) {
        try (InputStream stream = VanillaAgent.class.getResourceAsStream("/vanilla.properties")) {
            Properties properties = new Properties();
            properties.load(stream);
            instrumentation.addTransformer(new VanillaAgent(properties));
        } catch (Exception | LinkageError error) {
            System.err.println("Pelican suggestions disabled: " + error);
        }
    }

    private synchronized boolean bind(ClassLoader loader) throws Exception {
        if (game != null) return game == loader;
        URL jar = VanillaAgent.class.getProtectionDomain().getCodeSource().getLocation();
        // Keep a single runtime for the server, its network channels and subsequent reloads.
        ClassLoader child = new URLClassLoader(new URL[] {jar}, loader);
        Class<?> runtime = Class.forName("dev.pelicancmdsuggest.VanillaRuntime", false, child);
        MethodHandles.Lookup lookup = MethodHandles.publicLookup();
        MethodType single = MethodType.methodType(void.class, Object.class);
        attach = lookup.findStatic(runtime, "attach", single);
        install = lookup.findStatic(runtime, "install", single);
        if (commands) capture = lookup.findStatic(runtime, "capture", single.appendParameterTypes(Object.class));
        game = loader;
        return true;
    }

    @Override
    public byte[] transform(ClassLoader loader, String name, Class<?> type, ProtectionDomain domain, byte[] bytes) {
        if (!connection.equals(name) && !SERVER.equals(name) && !(commands && COMMANDS.equals(name))) return null;
        try {
            if (!bind(loader)) return null;
            ClassReader reader = new ClassReader(bytes);
            ClassWriter writer = new ClassWriter(reader, ClassWriter.COMPUTE_MAXS);
            reader.accept(new ClassVisitor(ASM9, writer) {
                @Override
                public MethodVisitor visitMethod(int access, String method, String desc, String signature, String[] exceptions) {
                    MethodVisitor mv = super.visitMethod(access, method, desc, signature, exceptions);
                    if (connection.equals(name)) {
                        if (!"channelActive".equals(method) || !"(Lio/netty/channel/ChannelHandlerContext;)V".equals(desc)) return mv;
                        return new MethodVisitor(ASM9, mv) {
                            @Override
                            public void visitCode() {
                                super.visitCode();
                                mv.visitVarInsn(ALOAD, 1);
                                mv.visitMethodInsn(INVOKESTATIC, name, HOOK, SINGLE, false);
                            }
                        };
                    }
                    if (!"<init>".equals(method)) return mv;
                    return new MethodVisitor(ASM9, mv) {
                        @Override
                        public void visitInsn(int opcode) {
                            if (opcode == RETURN && SERVER.equals(name)) {
                                mv.visitVarInsn(ALOAD, 0);
                                mv.visitMethodInsn(INVOKESTATIC, name, HOOK, SINGLE, false);
                            }
                            super.visitInsn(opcode);
                        }

                        @Override
                        public void visitMethodInsn(int opcode, String owner, String called, String descriptor, boolean itf) {
                            if (COMMANDS.equals(name) && opcode == INVOKESTATIC && "fromFullTree".equals(called)
                                && "net/minecraft/commands/SuggestionBox".equals(owner)
                                && "(Lcom/mojang/brigadier/CommandDispatcher;)Lnet/minecraft/commands/SuggestionBox;".equals(descriptor)) {
                                // Leave the original dispatcher on the stack for fromFullTree.
                                mv.visitInsn(DUP);
                                mv.visitVarInsn(ALOAD, 0);
                                mv.visitInsn(SWAP);
                                mv.visitMethodInsn(INVOKESTATIC, name, HOOK, PAIR, false);
                            }
                            super.visitMethodInsn(opcode, owner, called, descriptor, itf);
                        }
                    };
                }
            }, 0);
            bridge(writer, connection.equals(name) ? "install" : SERVER.equals(name) ? "attach" : "capture");
            return writer.toByteArray();
        } catch (Exception | LinkageError error) {
            System.err.println("Pelican could not instrument " + name + ": " + error);
            return null;
        }
    }

    // Resolve the handle through the system loader. A missing or failing hook must
    // return normally without changing the original method's stack or control flow.
    private static void bridge(ClassWriter writer, String field) {
        boolean pair = "capture".equals(field);
        String signature = pair ? PAIR : SINGLE;
        MethodVisitor mv = writer.visitMethod(ACC_PRIVATE | ACC_STATIC | ACC_SYNTHETIC, HOOK, signature, null, null);
        Label start = new Label(), end = new Label(), failure = new Label();
        mv.visitCode();
        mv.visitTryCatchBlock(start, end, failure, "java/lang/Throwable");
        mv.visitLabel(start);
        mv.visitMethodInsn(INVOKESTATIC, "java/lang/ClassLoader", "getSystemClassLoader", "()Ljava/lang/ClassLoader;", false);
        mv.visitLdcInsn(VanillaAgent.class.getName());
        mv.visitMethodInsn(INVOKEVIRTUAL, "java/lang/ClassLoader", "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", false);
        mv.visitLdcInsn(field);
        mv.visitMethodInsn(INVOKEVIRTUAL, "java/lang/Class", "getField", "(Ljava/lang/String;)Ljava/lang/reflect/Field;", false);
        mv.visitInsn(ACONST_NULL);
        mv.visitMethodInsn(INVOKEVIRTUAL, "java/lang/reflect/Field", "get", "(Ljava/lang/Object;)Ljava/lang/Object;", false);
        mv.visitTypeInsn(CHECKCAST, "java/lang/invoke/MethodHandle");
        mv.visitVarInsn(ALOAD, 0);
        if (pair) mv.visitVarInsn(ALOAD, 1);
        mv.visitMethodInsn(INVOKEVIRTUAL, "java/lang/invoke/MethodHandle", "invokeExact", signature, false);
        mv.visitLabel(end);
        mv.visitInsn(RETURN);
        mv.visitLabel(failure);
        mv.visitFrame(F_SAME1, 0, null, 1, new Object[] {"java/lang/Throwable"});
        mv.visitInsn(POP);
        mv.visitInsn(RETURN);
        mv.visitMaxs(0, 0);
        mv.visitEnd();
    }
}
