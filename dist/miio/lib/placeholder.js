"use strict";
const { Thing } = require("./thing");
const MiioApi = require("./device");
module.exports = class extends Thing.with(MiioApi) {
    static get type() {
        return "placeholder";
    }
};
//# sourceMappingURL=placeholder.js.map