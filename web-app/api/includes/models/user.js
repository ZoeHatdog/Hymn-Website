export const fields = {

    id: { type: "string", required: true },
    type: { type: "string", required: true },
    firstname: { type: "string", required: false },
    lastname: { type: "string", required: false },
    enabled: { type: "number", required: true },
    email: { type: "string", required: true },
    hash: { type: "string", required: true },
    updated: { type: "date", required: true },
    created: { type: "date", required: true },
};

export const table = "users";
export const primary_key = "id";
export const default_sort = "created DESC";
export const schema = "core";

