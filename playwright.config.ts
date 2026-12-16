import {defineConfig, devices} from "@playwright/test";
import dotenv from "dotenv";
import path from "path";

dotenv.config({path: path.resolve(__dirname, ".env"), quiet: true});

export default defineConfig({
    testDir: "./src",
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    workers: process.env.CI ? 1 : undefined,
    reporter: "html",
    use: {
        ...devices["Desktop Chrome"],
        screen: undefined,
        baseURL: process.env.SERVER_URL,
        actionTimeout: 30000,
        video: {
            mode: 'retain-on-failure',
            size: {
                width: 1280,
                height: 720,
            },
        },
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    timeout: 60000,
    projects: [
        {
            name: "setup",
            testMatch: "/src/setup.spec.ts",
        },
        ...(process.env.SKIP_ONBOARDING === "false"
            ? [
                {
                    name: "onboarding",
                    testMatch: "/src/onboarding.spec.ts",
                    dependencies: ["setup"],
                },
            ]
            : []),
        {
            name: "auth",
            testMatch: "/src/auth.spec.ts",
            dependencies: ["setup"],
        },
        {
            name: "oidc",
            testMatch: "/src/oidc.spec.ts",
            dependencies: ["auth"],
        },
        {
            name: "access-management",
            testMatch: "/src/access-management.spec.ts",
            dependencies: ["oidc"],
        },
        {
            name: "notification",
            testMatch: "/src/notification/**/*.spec.ts",
            dependencies: ["access-management"],
        },
        {
            name: "storage",
            testMatch: "/src/storage/**/*.spec.ts",
            dependencies: ["access-management"],
        },
        {
            name: "agent",
            testMatch: "/src/agent.spec.ts",
            dependencies: ["access-management"],
        },
        {
            name: "project",
            testMatch: "/src/project.spec.ts",
            dependencies: ["notification", "storage", "agent"],
        },
        {
            name: "pitr",
            testMatch: "/src/pitr.spec.ts",
            dependencies: ["project"],
        },
        {
            name: "import",
            testMatch: "/src/import.spec.ts",
            dependencies: ["project"],
        },
        {
            name: "readable-paths",
            testMatch: "/src/readable-paths.spec.ts",
            dependencies: ["import"],
        },
        {
            name: "dashboard",
            testMatch: "/src/dashboard.spec.ts",
            dependencies: ["readable-paths"],
        },
        // {
        //     name: "api",
        //     testMatch: "/src/api/*.spec.ts",
        //     dependencies: ["dashboard"],
        // },
        {
            name: "encryption",
            testMatch: "/src/encryption.spec.ts",
            dependencies: ["dashboard"],
        },
        {
            name: "organization",
            testMatch: "/src/organization.spec.ts",
            dependencies: ["encryption"],
        },
        {
            name: "cleanup",
            testMatch: "/src/cleanup.spec.ts",
            dependencies: ["organization"],
        },
    ],
});
