"use strict";
const Vacuum = require("./devices/vacuum");
const ViomiVacuum = require("./devices/viomivacuum");
const Placeholder = require("./placeholder");
const { Children } = require("./thing");
const { BasicDiscovery, TimedDiscovery, addService, removeService, search, } = require("./local-discovery");
function createMockHandle(model = "roborock.vacuum.s5") {
    const release = jest.fn();
    const call = jest.fn(async (method) => {
        if (method === "get_status") {
            return [
                {
                    state: 8,
                    battery: 95,
                    fan_power: 60,
                    error_code: 0,
                    clean_time: 120,
                    clean_area: 25000000,
                    in_cleaning: 0,
                },
            ];
        }
        if (method === "get_consumable") {
            return [
                {
                    main_brush_work_time: 100,
                    side_brush_work_time: 50,
                    filter_work_time: 25,
                    sensor_dirty_time: 10,
                },
            ];
        }
        return ["ok"];
    });
    return {
        ref: { release },
        api: {
            id: "123456",
            model,
            call,
        },
    };
}
describe("Local Thing and Vacuum replacement", () => {
    test("Vacuum initializes, matches type:vaccuum, polls state, and emits events", async () => {
        const handle = createMockHandle();
        const vacuum = new Vacuum(handle);
        expect(vacuum.matches("type:vaccuum")).toBe(true);
        expect(vacuum.matches("type:miio")).toBe(true);
        expect(vacuum.matches("type:miio:vacuum")).toBe(true);
        expect(vacuum.matches("cap:battery-level")).toBe(true);
        expect(vacuum.matches("cap:charging-state")).toBe(true);
        expect(vacuum.matches("cap:adjustable-fan-speed")).toBe(true);
        expect(vacuum instanceof Children).toBe(false);
        expect(vacuum.metadata.actions.fanSpeed).toBeDefined();
        expect(vacuum.metadata.actions.miioCall).toBeDefined();
        await vacuum.init();
        expect(await vacuum.batteryLevel()).toBe(95);
        expect(await vacuum.fanSpeed()).toBe(60);
        expect(await vacuum.charging).toBe(true);
        expect(await vacuum.cleaning()).toBe(false);
        const state = await vacuum.state();
        expect(state.batteryLevel).toBe(95);
        expect(state.fanSpeed).toBe(60);
        expect(state.charging).toBe(true);
        expect(state.cleaning).toBe(false);
        // Ensure uninitialized error is not emitted as null into state keys
        expect("error" in state).toBe(false);
        const stateEvents = [];
        const errorEvents = [];
        vacuum.on("stateChanged", (e) => stateEvents.push(e));
        vacuum.on("errorChanged", (e) => errorEvents.push(e));
        vacuum.setRawProperty("state", 5); // cleaning
        vacuum.setRawProperty("fan_power", 77);
        vacuum.setRawProperty("error_code", 8);
        vacuum.setRawProperty("state", 12); // error
        await new Promise((resolve) => setImmediate(resolve));
        expect(stateEvents).toEqual(expect.arrayContaining([
            { key: "charging", value: false },
            { key: "fanSpeed", value: 77 },
        ]));
        expect(errorEvents).toHaveLength(1);
        expect(errorEvents[0].id).toBe(8);
        expect(errorEvents[0].description).toBe("Unknown error 8");
        await vacuum.destroy();
        expect(handle.ref.release).toHaveBeenCalledTimes(1);
    });
    test("ViomiVacuum and Placeholder construct and expose expected types", () => {
        const viomi = new ViomiVacuum(createMockHandle("viomi.vacuum.v7"));
        expect(viomi.matches("type:vaccuum")).toBe(true);
        expect(viomi.matches("type:miio:vacuum")).toBe(true);
        const placeholder = new Placeholder(createMockHandle("unknown.device"));
        expect(placeholder.matches("type:placeholder")).toBe(true);
        expect(placeholder.matches("type:miio")).toBe(true);
        expect(placeholder.matches("type:vaccuum")).toBe(false);
    });
});
describe("Local Discovery replacement", () => {
    test("BasicDiscovery and MappedDiscovery emit available and unavailable", async () => {
        const base = new BasicDiscovery();
        const mapped = base.map((svc) => ({ id: "mapped:" + svc.id, raw: svc }));
        const available = [];
        const unavailable = [];
        mapped.on("available", (s) => available.push(s));
        mapped.on("unavailable", (s) => unavailable.push(s));
        mapped.start();
        base[addService]({ id: "dev1", address: "192.168.1.10" });
        await new Promise((resolve) => setImmediate(resolve));
        expect(available).toHaveLength(1);
        expect(available[0].id).toBe("mapped:dev1");
        base[removeService]("dev1");
        expect(unavailable).toHaveLength(1);
        expect(unavailable[0].id).toBe("mapped:dev1");
        mapped.stop();
    });
    test("TimedDiscovery triggers search on start and cleans up on stop", async () => {
        const searchFn = jest.fn();
        class TestTimed extends TimedDiscovery {
            [search]() {
                searchFn();
            }
        }
        const d = new TestTimed({ maxStaleTime: 60000 });
        d.start();
        await new Promise((resolve) => setImmediate(resolve));
        expect(searchFn).toHaveBeenCalledTimes(1);
        d.stop();
    });
});
//# sourceMappingURL=thing.test.js.map