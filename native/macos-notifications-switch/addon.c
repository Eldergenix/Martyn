#include <node_api.h>
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef void (*change_callback)(int32_t checked, void *context);
extern int32_t praxa_notifications_switch_update(void *view, const char *id,
    double x, double y, double width, double height, int32_t checked,
    int32_t disabled, int32_t visible, int32_t dark, int32_t reduce_motion,
    void *context, change_callback callback);
extern void praxa_notifications_switch_remove(const char *id);

typedef struct {
    napi_threadsafe_function callback;
    char id[129];
} control_context;

static control_context *active = NULL;

static void finalize_callback(napi_env env, void *data, void *hint) {
    (void)env;
    (void)hint;
    free(data);
}

static void call_js(napi_env env, napi_value callback, void *context, void *data) {
    (void)context;
    int32_t *checked = data;
    if (env != NULL && callback != NULL && checked != NULL) {
        napi_value value, receiver, result;
        if (napi_get_boolean(env, *checked != 0, &value) == napi_ok
            && napi_get_undefined(env, &receiver) == napi_ok) {
            napi_call_function(env, receiver, callback, 1, &value, &result);
        }
    }
    free(checked);
}

static void on_changed(int32_t checked, void *opaque) {
    control_context *context = opaque;
    if (context == NULL || context != active) return;
    int32_t *data = malloc(sizeof(*data));
    if (data == NULL) return;
    *data = checked;
    if (napi_call_threadsafe_function(context->callback, data, napi_tsfn_nonblocking) != napi_ok) free(data);
}

static void remove_active(void) {
    if (active == NULL) return;
    control_context *previous = active;
    active = NULL;
    // Detach Swift closures before releasing their callback context.
    praxa_notifications_switch_remove(previous->id);
    napi_release_threadsafe_function(previous->callback, napi_tsfn_abort);
}

static void cleanup(void *unused) {
    (void)unused;
    remove_active();
}

static int get_property(napi_env env, napi_value object, const char *key, napi_value *value) {
    return napi_get_named_property(env, object, key, value) == napi_ok;
}

static int get_number(napi_env env, napi_value object, const char *key, double *number) {
    napi_value value;
    return get_property(env, object, key, &value)
        && napi_get_value_double(env, value, number) == napi_ok && isfinite(*number);
}

static int get_bool(napi_env env, napi_value object, const char *key, bool *boolean) {
    napi_value value;
    return get_property(env, object, key, &value)
        && napi_get_value_bool(env, value, boolean) == napi_ok;
}

static int get_id(napi_env env, napi_value value, char id[129]) {
    size_t length = 0;
    if (napi_get_value_string_utf8(env, value, NULL, 0, &length) != napi_ok
        || length == 0 || length > 128) return 0;
    return napi_get_value_string_utf8(env, value, id, 129, &length) == napi_ok
        && strlen(id) == length;
}

static napi_value update(napi_env env, napi_callback_info info) {
    size_t count = 3, length = 0;
    napi_value args[3], id_value, bounds, result;
    napi_valuetype callback_type;
    void *buffer = NULL, *view = NULL;
    double x, y, width, height;
    bool checked, disabled, visible, dark, reduce_motion;
    char id[129];
    napi_get_boolean(env, false, &result);
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) != napi_ok || count != 3
        || napi_get_buffer_info(env, args[0], &buffer, &length) != napi_ok || length != sizeof(view)
        || !get_property(env, args[1], "controlId", &id_value) || !get_id(env, id_value, id)
        || !get_property(env, args[1], "bounds", &bounds)
        || !get_number(env, bounds, "x", &x) || !get_number(env, bounds, "y", &y)
        || !get_number(env, bounds, "width", &width) || !get_number(env, bounds, "height", &height)
        || width <= 0 || height <= 0 || width > 2048 || height > 2048
        || !get_bool(env, args[1], "checked", &checked) || !get_bool(env, args[1], "disabled", &disabled)
        || !get_bool(env, args[1], "visible", &visible) || !get_bool(env, args[1], "dark", &dark)
        || !get_bool(env, args[1], "reduceMotion", &reduce_motion)
        || napi_typeof(env, args[2], &callback_type) != napi_ok || callback_type != napi_function) return result;
    memcpy(&view, buffer, sizeof(view));
    if (view == NULL) return result;
    if (active != NULL && strcmp(active->id, id) != 0) remove_active();
    if (active == NULL) {
        control_context *context = calloc(1, sizeof(*context));
        if (context == NULL) return result;
        memcpy(context->id, id, strlen(id) + 1);
        napi_value resource_name;
        napi_create_string_utf8(env, "Praxa notifications switch", NAPI_AUTO_LENGTH, &resource_name);
        if (napi_create_threadsafe_function(env, args[2], NULL, resource_name, 4, 1,
            context, finalize_callback, NULL, call_js, &context->callback) != napi_ok) {
            free(context);
            return result;
        }
        napi_unref_threadsafe_function(env, context->callback);
        active = context;
    }
    int32_t attached = praxa_notifications_switch_update(view, id, x, y, width, height,
        checked, disabled, visible, dark, reduce_motion, active, on_changed);
    if (!attached) remove_active();
    napi_get_boolean(env, attached != 0, &result);
    return result;
}

static napi_value remove_control(napi_env env, napi_callback_info info) {
    size_t count = 1;
    napi_value args[1], result;
    char id[129];
    if (napi_get_cb_info(env, info, &count, args, NULL, NULL) == napi_ok && count == 1
        && get_id(env, args[0], id) && active != NULL && strcmp(active->id, id) == 0) remove_active();
    napi_get_undefined(env, &result);
    return result;
}

NAPI_MODULE_INIT() {
    const napi_property_descriptor methods[] = {
        { "update", NULL, update, NULL, NULL, NULL, napi_default, NULL },
        { "remove", NULL, remove_control, NULL, NULL, NULL, napi_default, NULL },
    };
    napi_define_properties(env, exports, 2, methods);
    napi_add_env_cleanup_hook(env, cleanup, NULL);
    return exports;
}
