import type { AssetContainer } from "@babylonjs/core/assetContainer";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine.pure";
import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color.pure";
import { Vector3 } from "@babylonjs/core/Maths/math.vector.pure";
import { Mesh } from "@babylonjs/core/Meshes/mesh.pure";
import { Scene } from "@babylonjs/core/scene.pure";

import { RegisterMmdOutlineRenderer } from "@/Loader/mmdOutlineRenderer.pure";
import { MmdStandardMaterialBuilder } from "@/Loader/mmdStandardMaterialBuilder";
import { RegisterPmdLoader } from "@/Loader/pmdLoader.pure";
import { RegisterPmxLoader } from "@/Loader/pmxLoader.pure";
import { SdefInjector } from "@/Loader/sdefInjector";
import { VmdLoader } from "@/Loader/vmdLoader";
import { RegisterMmdRuntimeModelAnimation } from "@/Runtime/Animation/mmdRuntimeModelAnimation.pure";
import { MmdMesh } from "@/Runtime/mmdMesh";
import type { MmdModel } from "@/Runtime/mmdModel";
import { MmdRuntime } from "@/Runtime/mmdRuntime";
import { MmdStandardMaterialProxy } from "@/Runtime/mmdStandardMaterialProxy";
import { MmdWasmInstanceTypeSPR } from "@/Runtime/Optimized/InstanceType/singlePhysicsRelease";
import { GetMmdWasmInstance } from "@/Runtime/Optimized/mmdWasmInstance";
import { MultiPhysicsRuntime } from "@/Runtime/Optimized/Physics/Bind/Impl/multiPhysicsRuntime";
import { MotionType } from "@/Runtime/Optimized/Physics/Bind/motionType";
import { PhysicsStaticPlaneShape } from "@/Runtime/Optimized/Physics/Bind/physicsShape";
import { RigidBody } from "@/Runtime/Optimized/Physics/Bind/rigidBody";
import { RigidBodyConstructionInfo } from "@/Runtime/Optimized/Physics/Bind/rigidBodyConstructionInfo";
import { MmdBulletPhysics } from "@/Runtime/Optimized/Physics/mmdBulletPhysics";

import type { ISceneBuilder } from "../baseRuntime";
import { CreateDefaultArcRotateCamera } from "../Util/createDefaultArcRotateCamera";
import { CreateDefaultGround } from "../Util/createDefaultGround";
import { CreateLightComponents } from "../Util/createLightComponents";

export class SceneBuilder implements ISceneBuilder {
    public async buildAsync(canvas: HTMLCanvasElement, engine: AbstractEngine): Promise<Scene> {
        RegisterPmxLoader();
        RegisterPmdLoader();
        RegisterMmdOutlineRenderer();
        RegisterMmdRuntimeModelAnimation();
        SdefInjector.OverrideEngineCreateEffect(engine);

        const scene = new Scene(engine);
        scene.clearColor = new Color4(0.15, 0.18, 0.23, 1);
        scene.ambientColor = new Color3(0.5, 0.5, 0.5);
        const camera = CreateDefaultArcRotateCamera(scene);
        camera.minZ = 0.01;
        camera.lowerRadiusLimit = 0.1;
        camera.wheelDeltaPercentage = 0.01;
        const { shadowGenerator } = CreateLightComponents(scene);
        CreateDefaultGround(scene);

        const wasmInstance = await GetMmdWasmInstance(new MmdWasmInstanceTypeSPR());
        const physicsRuntime = new MultiPhysicsRuntime(wasmInstance);
        physicsRuntime.setGravity(new Vector3(0, -98, 0));
        physicsRuntime.register(scene);
        const runtime = new MmdRuntime(null, new MmdBulletPhysics(physicsRuntime));
        runtime.register(scene);

        const groundShape = new PhysicsStaticPlaneShape(physicsRuntime, new Vector3(0, 1, 0), 0);
        const groundInfo = new RigidBodyConstructionInfo(wasmInstance);
        groundInfo.shape = groundShape;
        groundInfo.motionType = MotionType.Static;
        const groundBody = new RigidBody(physicsRuntime, groundInfo);
        groundInfo.dispose();
        if (!physicsRuntime.addRigidBodyToGlobal(groundBody)) {
            throw new Error("Failed to add the ground collision body to the physics world.");
        }
        scene.onDisposeObservable.addOnce(() => {
            runtime.dispose(scene);
            physicsRuntime.removeRigidBodyFromGlobal(groundBody);
            groundBody.dispose();
            groundShape.dispose();
            physicsRuntime.unregister();
            physicsRuntime.dispose();
        });
        const materialBuilder = new MmdStandardMaterialBuilder();
        const vmdLoader = new VmdLoader(scene);
        let container: AssetContainer | null = null;
        let model: MmdModel | null = null;

        const panel = document.createElement("div");
        panel.style.cssText = "position:absolute;top:16px;left:16px;max-width:420px;padding:16px;background:#18202eee;color:white;font:14px sans-serif;border-radius:8px;z-index:1";
        const title = document.createElement("h1");
        title.textContent = "MMD Demo";
        title.style.cssText = "font-size:22px;margin:0 0 12px";
        panel.appendChild(title);
        const instructions = document.createElement("p");
        instructions.textContent = "Rotate: drag. Zoom: scroll. Load a PMX/PMD with its textures, or select the model folder. VMD animation is optional. Bullet physics is enabled for models with rigid bodies and joints.";
        panel.appendChild(instructions);

        const filesLabel = document.createElement("label");
        filesLabel.textContent = "Model and texture files";
        const filesInput = document.createElement("input");
        filesInput.type = "file";
        filesInput.multiple = true;
        filesInput.style.cssText = "display:block;margin:8px 0 16px;max-width:100%";
        filesLabel.appendChild(filesInput);
        panel.appendChild(filesLabel);

        const folderLabel = document.createElement("label");
        folderLabel.textContent = "Model folder";
        const folderInput = document.createElement("input");
        folderInput.type = "file";
        folderInput.webkitdirectory = true;
        folderInput.multiple = true;
        folderInput.style.cssText = filesInput.style.cssText;
        folderLabel.appendChild(folderInput);
        panel.appendChild(folderLabel);

        const motionLabel = document.createElement("label");
        motionLabel.textContent = "VMD motion";
        const motionInput = document.createElement("input");
        motionInput.type = "file";
        motionInput.accept = ".vmd";
        motionInput.style.cssText = filesInput.style.cssText;
        motionLabel.appendChild(motionInput);
        panel.appendChild(motionLabel);
        const status = document.createElement("p");
        status.setAttribute("role", "status");
        panel.appendChild(status);
        const physicsStatus = document.createElement("p");
        physicsStatus.textContent = "Bullet physics ready.";
        panel.appendChild(physicsStatus);
        canvas.parentElement!.appendChild(panel);
        scene.onDisposeObservable.addOnce(() => panel.remove());

        const loadModelAsync = async(source: File | string, referenceFiles: File[] = []): Promise<void> => {
            const name = typeof source === "string" ? source.split("/").pop()! : source.name;
            status.textContent = `Loading ${name}...`;
            const relativePath = typeof source === "string" ? "" : source.webkitRelativePath;
            const nextContainer = await LoadAssetContainerAsync(source, scene, {
                rootUrl: relativePath.substring(0, relativePath.lastIndexOf("/") + 1),
                pluginOptions: {
                    mmdmodel: {
                        materialBuilder,
                        referenceFiles,
                        buildSkeleton: true,
                        buildMorph: true,
                        loggingEnabled: true
                    }
                }
            });
            const mesh = nextContainer.meshes[0];
            if (!(mesh instanceof Mesh) || !MmdMesh.isMmdMesh(mesh)) {
                nextContainer.dispose();
                throw new Error("The selected file did not contain an MMD model.");
            }
            const rigidBodyCount = mesh.metadata.rigidBodies.length;
            const jointCount = mesh.metadata.joints.length;
            runtime.pauseAnimation();
            if (model) runtime.destroyMmdModel(model);
            if (container) {
                for (const previousMesh of container.meshes) shadowGenerator.removeShadowCaster(previousMesh);
                container.dispose();
            }
            container = nextContainer;
            nextContainer.addAllToScene();
            model = MmdMesh.isMmdSkinnedMesh(mesh)
                ? runtime.createMmdModel(mesh, { buildPhysics: true, materialProxyConstructor: MmdStandardMaterialProxy })
                : null;
            physicsStatus.textContent = model && rigidBodyCount > 0
                ? `Bullet physics enabled: ${rigidBodyCount} rigid bodies, ${jointCount} joints.`
                : "Bullet physics ready; this model has no skinned rigid-body physics.";
            for (const child of mesh.metadata.meshes) {
                child.computeWorldMatrix(true);
                child.receiveShadows = true;
                shadowGenerator.addShadowCaster(child, false);
            }
            const bounds = mesh.getHierarchyBoundingVectors();
            camera.target.copyFrom(bounds.min.add(bounds.max).scaleInPlace(0.5));
            camera.radius = Math.max(bounds.max.subtract(bounds.min).length() * 1.5, 1);
            const vertices = mesh.metadata.meshes.reduce((total, child) => total + child.getTotalVertices(), 0);
            status.textContent = `Loaded ${name}: ${mesh.metadata.meshes.length} meshes, ${vertices} vertices.`;
        };

        const runLoadAsync = async(operation: () => Promise<void>): Promise<void> => {
            filesInput.disabled = folderInput.disabled = motionInput.disabled = true;
            try {
                await operation();
            } catch (error) {
                console.error("MMD demo loading failed", error);
                status.textContent = `Load failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`;
            } finally {
                filesInput.disabled = folderInput.disabled = false;
                motionInput.disabled = model === null;
            }
        };

        const loadFilesAsync = async(input: HTMLInputElement): Promise<void> => {
            const files = Array.from(input.files ?? []);
            const models = files.filter(file => /\.(pmx|pmd)$/i.test(file.name));
            if (models.length !== 1) throw new Error("Select exactly one PMX/PMD model and its texture files.");
            for (const file of files) {
                // The texture resolver keys local files by webkitRelativePath.
                if (file.webkitRelativePath === "") {
                    Object.defineProperty(file, "webkitRelativePath", { value: file.name });
                }
            }
            await loadModelAsync(models[0], files);
        };
        filesInput.onchange = (): void => {
            void runLoadAsync(() => loadFilesAsync(filesInput));
        };
        folderInput.onchange = (): void => {
            void runLoadAsync(() => loadFilesAsync(folderInput));
        };
        motionInput.onchange = (): void => {
            void runLoadAsync(async() => {
                const file = motionInput.files?.[0];
                if (!file || !model) throw new Error("Load a skinned MMD model and select a VMD file first.");
                status.textContent = `Loading ${file.name}...`;
                const animation = await vmdLoader.loadAsync(file.name, file);
                model.setRuntimeAnimation(model.createRuntimeAnimation(animation));
                await runtime.seekAnimation(0, true);
                await runtime.playAnimation();
                status.textContent = `Playing ${file.name}.`;
            });
        };

        await runLoadAsync(() => loadModelAsync("res/model/matcap_sample.pmx"));
        return scene;
    }
}
