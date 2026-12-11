cmake_minimum_required(VERSION 3.18)
project(gam3_ravine_godot LANGUAGES CXX)

set(GODOT_CPP_DIR "${CMAKE_CURRENT_SOURCE_DIR}/godot-cpp" CACHE PATH "Path to the Godot 4.5 godot-cpp checkout")
if(NOT EXISTS "${GODOT_CPP_DIR}/CMakeLists.txt")
    message(FATAL_ERROR "Set GODOT_CPP_DIR to the godot-cpp godot-4.5-stable checkout")
endif()

set(GODOTCPP_BUILD_PROFILE "${CMAKE_CURRENT_SOURCE_DIR}/godot_api.json" CACHE FILEPATH "Ravine adapter API profile")
add_subdirectory("${GODOT_CPP_DIR}" godot-cpp)

add_library(gam3_ravine SHARED
    src/ravine_close.cpp
    src/ravine_horizon.cpp
    src/ravine_skyline.cpp
    src/register_types.cpp
    src/ravine_world.cpp
)
target_compile_features(gam3_ravine PRIVATE cxx_std_17)
target_link_libraries(gam3_ravine PRIVATE godot::cpp)
set_target_properties(gam3_ravine PROPERTIES PREFIX "" CXX_VISIBILITY_PRESET hidden)

install(TARGETS gam3_ravine
    LIBRARY DESTINATION addons/gam3_ravine/bin
    RUNTIME DESTINATION addons/gam3_ravine/bin
)
install(FILES gam3_ravine.gdextension DESTINATION addons/gam3_ravine)
