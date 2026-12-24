"use strict";
const { EventEmitter } = require("events");
const createDebug = require("debug");
const addService = Symbol("addService");
const removeService = Symbol("removeService");
const search = Symbol("search");
const eventsSymbol = Symbol("events");
const debugSymbol = Symbol("debug");
const servicesSymbol = Symbol("services");
const parentSymbol = Symbol("parent");
const maxStaleTimeSymbol = Symbol("maxStaleTime");
const expireTimerSymbol = Symbol("expireTimer");
const searchTimeSymbol = Symbol("searchTime");
const searchTimerSymbol = Symbol("searchTimer");
const mapperSymbol = Symbol("mapper");
const availableSymbol = Symbol("available");
const unavailableSymbol = Symbol("unavailable");
const mapAndAddServiceSymbol = Symbol("mapAndAddService");
const mappedIdSymbol = Symbol("mappedId");
class AbstractDiscovery {
    constructor() {
        this[eventsSymbol] = new EventEmitter();
        this[debugSymbol] = createDebug("th:discovery:" + (this.constructor.type || "???"));
    }
    on(event, listener) {
        this[eventsSymbol].on(event, listener);
        return this;
    }
    off(event, listener) {
        this[eventsSymbol].off(event, listener);
        return this;
    }
    start() { }
    stop() { }
    map(mapper) {
        return new MappedDiscovery(this, mapper);
    }
}
class BasicDiscovery extends AbstractDiscovery {
    constructor() {
        super();
        this[servicesSymbol] = new Map();
        this.active = false;
    }
    get services() {
        return Array.from(this[servicesSymbol].values())
            .filter((s) => s.available)
            .map((s) => s.data);
    }
    start() {
        this.active = true;
    }
    stop() {
        this.active = false;
    }
    [addService](service) {
        if (typeof service !== "object" || service === null) {
            throw new Error("A service object is required");
        }
        if (!service.id) {
            throw new Error("Services must have an identifier");
        }
        let registration = this[servicesSymbol].get(service.id);
        if (!registration) {
            registration = {
                id: service.id,
                data: service,
            };
            this[servicesSymbol].set(service.id, registration);
        }
        const wasAvailable = registration.available;
        registration.lastSeen = Date.now();
        registration.available = true;
        if (!wasAvailable) {
            this[debugSymbol]("Service with id", service.id, "now available");
            this[eventsSymbol].emit("available", registration.data, this);
            return true;
        }
        return false;
    }
    [removeService](service) {
        if (typeof service === "undefined" || service === null)
            return;
        const id = typeof service === "string" ? service : service.id;
        const registration = this[servicesSymbol].get(id);
        if (registration) {
            this[servicesSymbol].delete(id);
            if (registration.available) {
                this[eventsSymbol].emit("unavailable", registration.data, this);
                this[debugSymbol]("Service with id", id, "no longer available");
            }
        }
    }
}
class ExpiringDiscovery extends BasicDiscovery {
    constructor(options) {
        if (!options)
            throw new Error("options must be specified");
        if (!options.maxStaleTime || options.maxStaleTime <= 0) {
            throw new Error("maxStaleTime option is required and needs to be a positive number");
        }
        super();
        this[maxStaleTimeSymbol] = options.maxStaleTime;
    }
    start() {
        super.start();
        this[expireTimerSymbol] = setInterval(() => {
            const oldest = Date.now() - this[maxStaleTimeSymbol];
            for (const service of this[servicesSymbol].values()) {
                if (service.lastSeen < oldest && !service.ref) {
                    this[removeService](service.data);
                }
            }
        }, Math.max(1000, this[maxStaleTimeSymbol] / 3));
    }
    stop() {
        clearInterval(this[expireTimerSymbol]);
        super.stop();
    }
}
function resolveTimedOptions(options) {
    const result = Object.assign({}, options);
    if (result.maxStaleTime && !result.searchTime) {
        result.searchTime = result.maxStaleTime / 3;
    }
    if (!result.maxStaleTime && result.searchTime) {
        result.maxStaleTime = result.searchTime * 3;
    }
    if (!result.searchTime) {
        throw new Error("Either maxStaleTime or searchTime needs to be specified");
    }
    return result;
}
class TimedDiscovery extends ExpiringDiscovery {
    constructor(options) {
        if (!options)
            throw new Error("options are required");
        const resolved = resolveTimedOptions(options);
        super(resolved);
        this[debugSymbol]("Searching every", resolved.searchTime, "ms");
        this[searchTimeSymbol] = resolved.searchTime;
    }
    [search]() {
        throw new Error("Search has not been implemented");
    }
    start() {
        super.start();
        const runSearch = () => {
            this[debugSymbol]("Searching for services");
            try {
                this[search]();
            }
            catch (ex) {
                this[debugSymbol]("Could not complete search", ex);
            }
        };
        this[searchTimerSymbol] = setInterval(runSearch, this[searchTimeSymbol]);
        setImmediate(runSearch);
    }
    stop() {
        clearInterval(this[searchTimerSymbol]);
        super.stop();
    }
}
class MappedDiscovery extends BasicDiscovery {
    static get type() {
        return "mapped";
    }
    constructor(parent, mapper) {
        super();
        this[parentSymbol] = parent;
        this[mapperSymbol] = mapper;
        this[availableSymbol] = this[availableSymbol].bind(this);
        this[unavailableSymbol] = this[unavailableSymbol].bind(this);
        if (parent.active) {
            parent.on("available", this[availableSymbol]);
            parent.on("unavailable", this[unavailableSymbol]);
            for (const service of parent.services) {
                this[mapAndAddServiceSymbol](service);
            }
            this.active = true;
        }
    }
    start() {
        if (this[parentSymbol].active)
            return;
        this[parentSymbol].on("available", this[availableSymbol]);
        this[parentSymbol].on("unavailable", this[unavailableSymbol]);
        this[parentSymbol].start();
        super.start();
    }
    stop() {
        this[parentSymbol].stop();
        this[parentSymbol].off("available", this[availableSymbol]);
        this[parentSymbol].off("unavailable", this[unavailableSymbol]);
        super.stop();
    }
    [mapAndAddServiceSymbol](service) {
        Promise.resolve(this[mapperSymbol](service))
            .then((mapped) => {
            if (mapped && mapped.id) {
                service[mappedIdSymbol] = mapped.id;
                this[addService](mapped);
            }
        })
            .catch((error) => this[debugSymbol]("Could not map service", error));
    }
    [availableSymbol](service) {
        this[mapAndAddServiceSymbol](service);
    }
    [unavailableSymbol](service) {
        const id = service[mappedIdSymbol];
        if (!id)
            return;
        this[removeService](id);
    }
}
module.exports = {
    AbstractDiscovery,
    BasicDiscovery,
    ExpiringDiscovery,
    TimedDiscovery,
    search,
    addService,
    removeService,
};
//# sourceMappingURL=local-discovery.js.map