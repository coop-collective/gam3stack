"""A short way to write material graphs in Python."""
import unreal

EDIT = unreal.MaterialEditingLibrary
TOOLS = unreal.AssetToolsHelpers.get_asset_tools()
P = unreal.MaterialProperty
F1, F2, F3, F4 = (getattr(unreal.CustomMaterialOutputType, f"CMOT_FLOAT{n}") for n in (1, 2, 3, 4))


def asset(path, cls, factory):
    """The asset at the path, made when it is missing. Reusing it keeps every reference to it alive."""
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        return unreal.EditorAssetLibrary.load_asset(path)
    folder, name = path.rsplit("/", 1)
    made = TOOLS.create_asset(name, folder, cls, factory)
    if not made:
        raise RuntimeError(f"could not create {path}")
    return made


def struct(cls, **values):
    out = cls()
    for key, value in values.items():
        out.set_editor_property(key, value)
    return out


class Graph:
    """Nodes are (expression, output name) pairs, so any output can feed any input."""

    def __init__(self, target):
        self.target, self.function, self.row = target, isinstance(target, unreal.MaterialFunction), 0
        (EDIT.delete_all_material_expressions_in_function if self.function else EDIT.delete_all_material_expressions)(target)

    def node(self, cls, links=None, **props):
        self.row += 1
        make = EDIT.create_material_expression_in_function if self.function else EDIT.create_material_expression
        expr = make(self.target, getattr(unreal, "MaterialExpression" + cls), -300 * (1 + self.row % 6), 140 * (self.row // 6))
        for key, value in props.items():
            expr.set_editor_property(key, value)
        for name, source in (links or {}).items():
            self.link(source, expr, name)
        return (expr, "")

    def link(self, source, expr, name):
        source = self.value(source)
        if not EDIT.connect_material_expressions(source[0], source[1], expr, name):
            raise RuntimeError(f"cannot connect {source[0].get_name()}.{source[1]} to {expr.get_name()}.{name}")

    def value(self, v):
        if isinstance(v, (int, float)):
            return self.node("Constant", r=float(v))
        if isinstance(v, (list, tuple)) and v and isinstance(v[0], (int, float)):
            if len(v) == 2:
                return self.node("Constant2Vector", r=float(v[0]), g=float(v[1]))
            return self.node("Constant3Vector" if len(v) == 3 else "Constant4Vector", constant=unreal.LinearColor(*[float(c) for c in v]))
        return v

    def out(self, node, name):
        return (node[0], name)

    def custom(self, code, inputs, output=F1, extra=None, include="/WorldCompiler/Ground.ush", title="Custom"):
        """HLSL with named inputs. extra: {name: type} adds outputs, which the code assigns by name."""
        expr = self.node("Custom", code=code, output_type=output, description=title, include_file_paths=[include] if include else [],
                         inputs=[struct(unreal.CustomInput, input_name=n) for n in inputs],
                         additional_outputs=[struct(unreal.CustomOutput, output_name=n, output_type=t) for n, t in (extra or {}).items()])[0]
        for name, source in inputs.items():
            self.link(source, expr, name)
        return (expr, "")

    def math(self, op, a, b=None):
        return self.node(op, {"A": a, "B": b} if b is not None else {"": a})

    def param(self, name, value, group="World"):
        if isinstance(value, (int, float)):
            return self.node("ScalarParameter", parameter_name=name, default_value=float(value), group=group)
        return self.node("VectorParameter", parameter_name=name, default_value=unreal.LinearColor(*[float(c) for c in value]), group=group)

    def world_position(self):
        """World position in metres before displacement, as plain floats."""
        at = self.node("WorldPosition", world_position_shader_offset=unreal.WorldPositionIncludedOffsets.WPT_EXCLUDE_ALL_SHADER_OFFSETS)
        return self.math("Divide", self.node("TruncateLWC", {"": at}), 100.0)

    def output(self, source, prop, name=None):
        source = self.value(source)
        if not EDIT.connect_material_property(source[0], source[1], prop):
            raise RuntimeError(f"cannot connect {source[0].get_name()} to {prop}")

    def finish(self):
        if self.function:
            EDIT.update_material_function(self.target)
            errors = []
        else:
            EDIT.recompile_material(self.target)
            unreal.WorldCompilerEditorLibrary.finish_compiling()
            errors = list(unreal.WorldCompilerEditorLibrary.material_errors(self.target))
        unreal.EditorAssetLibrary.save_loaded_asset(self.target, False)
        if errors:
            raise RuntimeError(f"{self.target.get_name()} does not compile:\n" + "\n".join(errors[:12]))
        return self.target
