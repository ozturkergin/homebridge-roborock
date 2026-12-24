"use strict";
const { EventEmitter } = require("events");
const util = require("util");
const createDebug = require("debug");
const idSymbol = Symbol("id");
const debugSymbol = Symbol("debug");
const eventQueueSymbol = Symbol("eventQueue");
const eventEmitterSymbol = Symbol("eventEmitter");
const isInitializedSymbol = Symbol("isInitialized");
const isDestroyedSymbol = Symbol("isDestroyed");
const stateSymbol = Symbol("state");
const pollDurationSymbol = Symbol("pollDuration");
const pollTimerSymbol = Symbol("pollTimer");
const maxPollFailuresSymbol = Symbol("maxPollFailures");
const pollFailuresSymbol = Symbol("pollFailures");
const appliedMixinsSymbol = Symbol("appliedMixins");
const metadataThingSymbol = Symbol("metadataThing");
const metadataNameSymbol = Symbol("metadataName");
function toBoolean(value) {
    if (typeof value === "boolean")
        return value;
    const normalized = String(value).toLowerCase();
    if (normalized === "true" ||
        normalized === "yes" ||
        normalized === "on" ||
        normalized === "1") {
        return true;
    }
    if (normalized === "false" ||
        normalized === "no" ||
        normalized === "off" ||
        normalized === "0") {
        return false;
    }
    throw new Error("Can not translate `" + value + "` into a boolean");
}
function toPercentage(value, required = false) {
    if (required && (typeof value === "undefined" || value === null)) {
        throw new Error("Value required");
    }
    if (typeof value === "string") {
        let trimmed = value.trim();
        if (trimmed.endsWith("%")) {
            trimmed = trimmed.slice(0, -1).trim();
        }
        const parsed = Number(trimmed);
        if (Number.isNaN(parsed)) {
            throw new Error("Could not convert into a number: " + value);
        }
        return parsed;
    }
    if (typeof value !== "number") {
        throw new Error("Can not translate to a percentage");
    }
    return value;
}
class Code {
    constructor(id, description) {
        this.id = id;
        this.description = description;
    }
    static parse(value) {
        const idx = value.indexOf(":");
        if (idx >= 0) {
            return new Code(value.substring(0, idx).trim(), value.substring(idx + 1).trim());
        }
        return new Code(value.trim());
    }
}
function toCode(value) {
    if (value instanceof Code)
        return value;
    if (typeof value === "object" && value !== null) {
        if (Array.isArray(value)) {
            return new Code(value[0], value[1]);
        }
        return new Code(value.id || value.code, value.description || value.message);
    }
    if (typeof value === "string")
        return Code.parse(value);
    if (typeof value === "number")
        return Code.parse(String(value));
    throw new Error("Can not convert into code");
}
class ActionBuilder {
    constructor(name, callback) {
        this._name = name;
        this._callback = callback;
        this._description = "";
        this._arguments = [];
        this._returnType = { type: "mixed", description: "" };
        this._getterFor = null;
    }
    description(description) {
        this._description = description || "";
        return this;
    }
    returns(type, description) {
        this._returnType = { type, description };
        return this;
    }
    argument(type, optional, description) {
        if (typeof optional !== "boolean") {
            description = optional;
            optional = false;
        }
        this._arguments.push({
            type,
            optional,
            description: description || "",
        });
        return this;
    }
    getterForState(state) {
        this._getterFor = state;
        return this;
    }
    done() {
        const def = {
            name: this._name,
            arguments: this._arguments,
            returnType: this._returnType,
        };
        if (this._description)
            def.description = this._description;
        if (this._getterFor)
            def.getterForState = this._getterFor;
        return this._callback(def);
    }
}
class SimpleDefBuilder {
    constructor(name, callback) {
        this._name = name;
        this._callback = callback;
        this._description = "";
        this._type = "mixed";
    }
    description(description) {
        this._description = description || "";
        return this;
    }
    type(type) {
        this._type = type;
        return this;
    }
    done() {
        const def = { name: this._name, type: this._type };
        if (this._description)
            def.description = this._description;
        return this._callback(def);
    }
}
class DefinitionBuilder {
    constructor() {
        this._actions = {};
        this._events = {};
        this._state = {};
        this._tags = [];
    }
    markWith(tags) {
        this._tags = tags;
    }
    action(name) {
        return new ActionBuilder(name, (def) => {
            if (this._actions[name])
                return this;
            def.tags = this._tags;
            this._actions[name] = def;
            return this;
        });
    }
    event(name) {
        return new SimpleDefBuilder(name, (def) => {
            def.tags = this._tags;
            this._events[name] = def;
            return this;
        });
    }
    state(name) {
        return new SimpleDefBuilder(name, (def) => {
            def.tags = this._tags;
            this._state[name] = def;
            return this;
        });
    }
    done() {
        return {
            actions: this._actions,
            state: this._state,
            events: this._events,
        };
    }
}
class Metadata {
    constructor(instance) {
        this[metadataThingSymbol] = instance;
        this.types = new Set();
        this.capabilities = new Set();
    }
    get name() {
        return this[metadataNameSymbol];
    }
    set name(n) {
        if (this[metadataNameSymbol] !== n) {
            this[metadataNameSymbol] = n;
            this[metadataThingSymbol].emitEvent("thing:metadata", this);
        }
    }
    addTypes(...types) {
        for (const type of types)
            this.types.add(type);
        this[metadataThingSymbol].emitEvent("thing:metadata", this);
        return this;
    }
    addCapabilities(...caps) {
        for (const cap of caps)
            this.capabilities.add(cap);
        this[metadataThingSymbol].emitEvent("thing:metadata", this);
        return this;
    }
    removeCapabilities(...caps) {
        for (const cap of caps)
            this.capabilities.delete(cap);
        this[metadataThingSymbol].emitEvent("thing:metadata", this);
        return this;
    }
    hasType(type) {
        return this.types.has(type);
    }
    hasCapability(cap) {
        return this.capabilities.has(cap);
    }
    matches(...tags) {
        for (const tag of tags) {
            if (tag.startsWith("type:")) {
                if (!this.hasType(tag.substring(5)))
                    return false;
            }
            else if (tag.startsWith("cap:")) {
                if (!this.hasCapability(tag.substring(4)))
                    return false;
            }
            else {
                return false;
            }
        }
        return true;
    }
}
function collectProp(metadata, tags, prefix, method, ctor, prop) {
    if (!Object.prototype.hasOwnProperty.call(ctor, prop))
        return;
    const val = ctor[prop];
    if (typeof val === "undefined" || val === null)
        return;
    if (typeof val === "string") {
        metadata[method](val);
        tags.push(prefix + ":" + val);
    }
    else if (Array.isArray(val)) {
        metadata[method](...val);
        for (const item of val)
            tags.push(prefix + ":" + item);
    }
}
function collectMetadata(Root, instance) {
    const metadata = new Metadata(instance);
    const builder = new DefinitionBuilder();
    let ctor = instance.constructor;
    while (ctor && ctor !== Root && ctor !== Object) {
        const tags = [];
        collectProp(metadata, tags, "type", "addTypes", ctor, "types");
        collectProp(metadata, tags, "type", "addTypes", ctor, "type");
        collectProp(metadata, tags, "cap", "addCapabilities", ctor, "capabilities");
        collectProp(metadata, tags, "cap", "addCapabilities", ctor, "capability");
        builder.markWith(tags);
        const api = ctor.availableAPI;
        if (typeof api === "function") {
            api(builder);
        }
        else if (Array.isArray(api)) {
            for (const action of api)
                builder.action(action).done();
        }
        ctor = Object.getPrototypeOf(ctor);
    }
    Object.assign(metadata, builder.done());
    return metadata;
}
function hasMixin(ctor, mixinFn) {
    let cur = ctor;
    while (cur && cur !== Object) {
        if (cur[appliedMixinsSymbol] && cur[appliedMixinsSymbol].has(mixinFn)) {
            return true;
        }
        cur = Object.getPrototypeOf(cur);
    }
    return false;
}
function applyMixins(Base, mixins) {
    let current = Base;
    for (const mixin of mixins) {
        const fn = mixin._mixinFn || mixin;
        if (hasMixin(current, fn))
            continue;
        const Next = fn(current);
        if (!Object.prototype.hasOwnProperty.call(Next, appliedMixinsSymbol)) {
            Next[appliedMixinsSymbol] = new Set();
        }
        Next[appliedMixinsSymbol].add(fn);
        attachWith(Next);
        current = Next;
    }
    return current;
}
function attachWith(cls) {
    cls.with = function (...mixins) {
        return applyMixins(this, mixins);
    };
    return cls;
}
function createMixin(fn) {
    const mixin = {
        _mixinFn: fn,
        [Symbol.hasInstance](instance) {
            return Boolean(instance && hasMixin(instance.constructor, fn));
        },
    };
    return mixin;
}
function createType(Base, fn) {
    const TypeClass = applyMixins(Base, [fn]);
    TypeClass._mixinFn = fn;
    Object.defineProperty(TypeClass, Symbol.hasInstance, {
        configurable: true,
        value(instance) {
            return Boolean(instance && hasMixin(instance.constructor, fn));
        },
    });
    return TypeClass;
}
class Thing {
    constructor() {
        this.metadata = collectMetadata(Thing, this);
        this[eventQueueSymbol] = [];
        this[eventEmitterSymbol] = new EventEmitter();
    }
    get id() {
        return this[idSymbol] || null;
    }
    set id(identifier) {
        if (this[isInitializedSymbol]) {
            throw new Error("Identifier can not be changed after initialization has been done");
        }
        if (typeof identifier !== "string") {
            throw new Error("Identifier should be a string");
        }
        this[idSymbol] = identifier;
    }
    init() {
        if (this[isInitializedSymbol])
            return Promise.resolve(this);
        this[isDestroyedSymbol] = false;
        return Promise.resolve(this.initCallback()).then(() => {
            if (typeof this.id !== "string") {
                throw new Error("Identifier needs to be set either during thing construction or during init");
            }
            if (this.id.indexOf(":") <= 0) {
                throw new Error("Identifier does not contain a namespace, currently: `" +
                    this.id +
                    "`");
            }
            this[isInitializedSymbol] = true;
            this.emitEvent("thing:initialized");
            return this;
        });
    }
    initCallback() {
        return Promise.resolve();
    }
    destroy() {
        if (!this[isInitializedSymbol] || this[isDestroyedSymbol]) {
            return Promise.resolve();
        }
        this[isDestroyedSymbol] = true;
        this[isInitializedSymbol] = false;
        return Promise.resolve(this.destroyCallback()).then(() => {
            this.emitEvent("thing:destroyed");
        });
    }
    destroyCallback() {
        return Promise.resolve();
    }
    emitEvent(event, data, options) {
        const queue = this[eventQueueSymbol];
        if (!queue)
            return;
        const shouldQueueEmit = queue.length === 0;
        const multiple = options ? options.multiple : false;
        if (!multiple) {
            const idx = queue.findIndex((e) => e[0] === event);
            if (idx >= 0)
                queue.splice(idx, 1);
        }
        else if (typeof multiple === "function") {
            for (let i = 0; i < queue.length; i++) {
                const e = queue[i];
                if (e[0] === event && multiple(e[1])) {
                    queue.splice(i, 1);
                    break;
                }
            }
        }
        queue.push([event, data]);
        if (shouldQueueEmit) {
            setImmediate(() => {
                const emitter = this[eventEmitterSymbol];
                const pending = this[eventQueueSymbol];
                this[eventQueueSymbol] = [];
                for (const e of pending) {
                    if (e[0] === "error" && emitter.listenerCount("error") === 0) {
                        continue;
                    }
                    emitter.emit(e[0], e[1], this);
                }
            });
        }
    }
    on(event, listener) {
        this[eventEmitterSymbol].on(event, listener);
        return this;
    }
    off(event, listener) {
        this[eventEmitterSymbol].off(event, listener);
        return this;
    }
    debug(...args) {
        if (!this[debugSymbol]) {
            this[debugSymbol] = createDebug("thing:" + this.id);
        }
        this[debugSymbol](...args);
    }
    matches(...tags) {
        return this.metadata.matches(...tags);
    }
    static type(fn) {
        return createType(Thing, fn);
    }
    static mixin(fn) {
        return createMixin(fn);
    }
}
attachWith(Thing);
const State = Thing.mixin((Parent) => class extends Parent {
    static availableAPI(builder) {
        builder
            .event("stateChanged")
            .type("object")
            .description("The state of the appliance has changed")
            .done();
        builder
            .action("state")
            .description("Get the current state")
            .returns("object")
            .done();
    }
    static get capability() {
        return "state";
    }
    constructor(...args) {
        super(...args);
        this[stateSymbol] = {};
    }
    state() {
        return Promise.resolve(this[stateSymbol]);
    }
    updateState(key, value) {
        const current = this[stateSymbol][key];
        if ((current == null && value == null) ||
            util.isDeepStrictEqual(current, value)) {
            return false;
        }
        this[stateSymbol][key] = value;
        this.emitEvent("stateChanged", { key, value }, { multiple: (e) => e.key === key });
        return true;
    }
    removeState(key) {
        const hadValue = typeof this[stateSymbol][key] !== "undefined";
        delete this[stateSymbol][key];
        if (hadValue) {
            this.emitEvent("stateChanged", { key, value: null }, { multiple: (e) => e.key === key });
        }
    }
    getState(key, defaultValue = null) {
        const value = this[stateSymbol][key];
        return typeof value === "undefined" ? defaultValue : value;
    }
});
const Polling = Thing.mixin((Parent) => class extends Parent {
    constructor(...args) {
        super(...args);
        this[pollDurationSymbol] = 30000;
        this.internalPoll = this.internalPoll.bind(this);
        this[maxPollFailuresSymbol] = -1;
        this[pollFailuresSymbol] = 0;
    }
    updatePollDuration(ms) {
        this[pollDurationSymbol] = ms;
        if (this[pollTimerSymbol]) {
            clearTimeout(this[pollTimerSymbol]);
            this[pollTimerSymbol] = setTimeout(this.internalPoll, ms);
        }
    }
    updateMaxPollFailures(failures) {
        this[maxPollFailuresSymbol] = failures;
    }
    initCallback() {
        return super.initCallback().then(() => this.internalPoll(true));
    }
    destroyCallback() {
        return super.destroyCallback().then(() => {
            clearTimeout(this[pollTimerSymbol]);
            this[pollTimerSymbol] = null;
        });
    }
    internalPoll(isInitial = false) {
        const time = Date.now();
        return Promise.resolve(this.poll(isInitial))
            .catch((ex) => {
            this.debug("Could not poll:", ex);
            return new Error("Polling issue");
        })
            .then((r) => {
            if (r instanceof Error) {
                this[pollFailuresSymbol]++;
                if (this[maxPollFailuresSymbol] > 0 &&
                    this[maxPollFailuresSymbol] <= this[pollFailuresSymbol]) {
                    this.destroy();
                    return;
                }
            }
            else {
                this[pollFailuresSymbol] = 0;
            }
            if (this[isDestroyedSymbol])
                return;
            const diff = Date.now() - time;
            const d = this[pollDurationSymbol];
            let nextTime = d - diff;
            while (nextTime < 0)
                nextTime += d;
            this[pollTimerSymbol] = setTimeout(this.internalPoll, nextTime);
        });
    }
    poll() {
        throw new Error("Poll has not been implemented");
    }
});
const ErrorState = Thing.mixin((Parent) => class extends Parent.with(State) {
    static availableAPI(builder) {
        builder
            .state("error")
            .type("string")
            .description("Error code, or null if no error")
            .done();
        builder
            .event("errorChanged")
            .type("code")
            .description("If the current error code changes")
            .done();
        builder
            .event("error")
            .type("code")
            .description("Thing has encountered an error")
            .done();
        builder
            .event("errorCleared")
            .description("Error of thing has been cleared")
            .done();
        builder
            .action("error")
            .description("Get the current error state")
            .returns("code", "The current error state or null if no error")
            .done();
    }
    static get capability() {
        return "error-state";
    }
    constructor(...args) {
        super(...args);
        this.updateState("error", null);
    }
    get error() {
        return Promise.resolve(this.getState("error"));
    }
    updateError(error) {
        const normalized = error ? toCode(error) : null;
        if (this.updateState("error", normalized)) {
            this.emitEvent("errorChanged", normalized);
            if (normalized) {
                this.emitEvent("error", normalized);
            }
            else {
                this.emitEvent("errorCleared");
            }
        }
    }
});
const BatteryLevel = Thing.mixin((Parent) => class extends Parent.with(State) {
    static availableAPI(builder) {
        builder
            .state("batteryLevel")
            .type("percentage")
            .description("Current battery level of the appliance")
            .done();
        builder
            .event("batteryLevelChanged")
            .type("percentage")
            .description("Battery level of the appliance has changed")
            .done();
        builder
            .action("batteryLevel")
            .description("Get the battery level of the appliance")
            .returns("percentage", "Current battery level")
            .done();
    }
    static get capability() {
        return "battery-level";
    }
    constructor(...args) {
        super(...args);
        this.updateState("batteryLevel", -1);
    }
    batteryLevel() {
        return Promise.resolve(this.getState("batteryLevel"));
    }
    updateBatteryLevel(level) {
        const normalized = toPercentage(level);
        if (this.updateState("batteryLevel", normalized)) {
            this.emitEvent("batteryLevelChanged", normalized);
        }
    }
});
const ChargingState = Thing.mixin((Parent) => class extends Parent.with(State) {
    static availableAPI(builder) {
        builder
            .state("charging")
            .type("boolean")
            .description("If the thing is charging")
            .done();
        builder
            .event("chargingChanged")
            .type("boolean")
            .description("Charging state of the thing has changed")
            .done();
        builder
            .event("chargingStarted")
            .description("Charging has started")
            .done();
        builder
            .event("chargingStopped")
            .description("Charging has stopped")
            .done();
        builder
            .action("charging")
            .description("Get charging state")
            .returns("boolean", "If thing is charging")
            .done();
    }
    static get capability() {
        return "charging-state";
    }
    constructor(...args) {
        super(...args);
        this.updateState("charging", false);
    }
    get charging() {
        return Promise.resolve(this.getState("charging"));
    }
    updateCharging(charging) {
        const normalized = toBoolean(charging);
        if (this.updateState("charging", normalized)) {
            this.emitEvent("chargingChanged", normalized);
            this.emitEvent(normalized ? "chargingStarted" : "chargingStopped");
        }
    }
});
const AutonomousCharging = Thing.mixin((Parent) => class extends Parent.with(State, ChargingState) {
    static get capability() {
        return "autonomous-charging";
    }
    static availableAPI(builder) {
        builder.action("charge").description("Start charging thing").done();
    }
    charge() {
        try {
            return Promise.resolve(this.activateCharging()).then(() => null);
        }
        catch (ex) {
            return Promise.reject(ex);
        }
    }
    activateCharging() {
        throw new Error("activateCharging not implemented");
    }
});
const CleaningState = Thing.mixin((Parent) => class extends Parent.with(ErrorState, State) {
    static get capability() {
        return "cleaning-state";
    }
    static availableAPI(builder) {
        builder
            .state("cleaning")
            .type("boolean")
            .description("If the thing is currently cleaning")
            .done();
        builder
            .event("cleaningChanged")
            .type("boolean")
            .description("Cleaning state of the thing has changed")
            .done();
        builder
            .event("cleaningStarted")
            .description("Cleaning has started")
            .done();
        builder
            .event("cleaningDone")
            .description("Cleaning is done without any errors")
            .done();
        builder
            .event("cleaningError")
            .description("Error encountered during cleaning")
            .done();
        builder
            .event("cleaningStopped")
            .description("Cleaning has stopped")
            .done();
        builder
            .action("cleaning")
            .description("Get the cleaning state")
            .returns("boolean", "If thing is currently cleaning")
            .done();
    }
    constructor(...args) {
        super(...args);
        this.updateState("cleaning", false);
    }
    cleaning() {
        return Promise.resolve(this.getState("cleaning"));
    }
    updateCleaning(cleaning) {
        const normalized = toBoolean(cleaning);
        if (this.updateState("cleaning", normalized)) {
            this.emitEvent("cleaningChanged", normalized);
            if (normalized) {
                this.emitEvent("cleaningStarted");
            }
            else {
                const currentError = this.getState("error");
                if (currentError === null) {
                    this.emitEvent("cleaningDone");
                }
                else {
                    this.emitEvent("cleaningError", currentError);
                }
                this.emitEvent("cleaningStopped");
            }
        }
    }
    updateError(error) {
        super.updateError(error);
        this.updateCleaning(false);
    }
});
const AutonomousCleaning = Thing.mixin((Parent) => class extends Parent.with(State, CleaningState) {
    static get capability() {
        return "autonomous-cleaning";
    }
    static availableAPI(builder) {
        builder.action("clean").description("Start cleaning").done();
        builder.action("stop").description("Stop cleaning").done();
    }
    clean() {
        try {
            return Promise.resolve(this.activateCleaning()).then(() => null);
        }
        catch (ex) {
            return Promise.reject(ex);
        }
    }
    stop() {
        try {
            return Promise.resolve(this.deactivateCleaning()).then(() => null);
        }
        catch (ex) {
            return Promise.reject(ex);
        }
    }
    activateCleaning() {
        throw new Error("activateCleaning not implemented");
    }
    deactivateCleaning() {
        throw new Error("deactivateCleaning not implemented");
    }
});
const SpotCleaning = Thing.mixin((Parent) => class extends Parent.with(State, CleaningState) {
    static get capability() {
        return "spot-cleaning";
    }
    static availableAPI(builder) {
        builder
            .action("spotClean")
            .description("Request that the thing performs spot cleaning")
            .done();
    }
    spotClean() {
        try {
            return Promise.resolve(this.activateSpotClean()).then(() => null);
        }
        catch (ex) {
            return Promise.reject(ex);
        }
    }
    activateSpotClean() {
        throw new Error("activateSpotClean not implemented");
    }
});
const FanSpeed = Thing.mixin((Parent) => class extends Parent.with(State) {
    static get capability() {
        return "fan-speed";
    }
    static availableAPI(builder) {
        builder
            .event("fanSpeedChanged")
            .type("percentage")
            .description("The fan speed has changed")
            .done();
        builder
            .action("fanSpeed")
            .description("Get the fan speed")
            .returns("percentage", "Current fan speed")
            .done();
    }
    fanSpeed() {
        return Promise.resolve(this.getState("fanSpeed"));
    }
    updateFanSpeed(speed) {
        const normalized = toPercentage(speed);
        if (this.updateState("fanSpeed", normalized)) {
            this.emitEvent("fanSpeedChanged", normalized);
        }
    }
});
const AdjustableFanSpeed = Thing.mixin((Parent) => class extends Parent.with(FanSpeed) {
    static get capability() {
        return "adjustable-fan-speed";
    }
    static availableAPI(builder) {
        builder
            .action("fanSpeed")
            .description("Get or set the fan speed")
            .argument("percentage", true, "Optional fan speed to set")
            .returns("percentage", "The fan speed")
            .done();
    }
    fanSpeed(speed) {
        if (typeof speed === "undefined") {
            return super.fanSpeed();
        }
        return this.setFanSpeed(speed);
    }
    setFanSpeed(speed) {
        const normalized = toPercentage(speed, true);
        try {
            return Promise.resolve(this.changeFanSpeed(normalized)).then(() => super.fanSpeed());
        }
        catch (ex) {
            return Promise.reject(ex);
        }
    }
    changeFanSpeed() {
        throw new Error("changeFanSpeed not implemented");
    }
});
const Vacuum = Thing.type((Parent) => class extends Parent {
    static get types() {
        // Keep "vaccuum" for compatibility with DeviceManager's matches("type:vaccuum")
        return ["vaccuum", "vacuum"];
    }
});
const Children = Thing.mixin((Parent) => class extends Parent {
    static get capability() {
        return "children";
    }
    children() {
        return [];
    }
});
module.exports = {
    Thing,
    Polling,
    State,
    ErrorState,
    BatteryLevel,
    ChargingState,
    AutonomousCharging,
    CleaningState,
    AutonomousCleaning,
    SpotCleaning,
    FanSpeed,
    AdjustableFanSpeed,
    Vacuum,
    Children,
    Code,
};
//# sourceMappingURL=thing.js.map