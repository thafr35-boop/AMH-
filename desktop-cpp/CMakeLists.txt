cmake_minimum_required(VERSION 3.16)
project(AMHAccountingDesktop VERSION 2.51.10 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(AMH_DEFAULT_CLOUD_ORIGIN "" CACHE STRING "Optional published HTTPS cloud origin baked into the native desktop binary")

if(MSVC)
  add_compile_options(/utf-8 /O2 /W3 /DUNICODE /D_UNICODE /DWIN32_LEAN_AND_MEAN /DNOMINMAX)
else()
  add_compile_options(-O2 -Wall -municode -DUNICODE -D_UNICODE -DWIN32_LEAN_AND_MEAN -DNOMINMAX)
endif()

add_executable(AMH-Accounting WIN32
  src/main.cpp
  src/local_server.cpp
  src/win_printer.cpp
  src/resources.rc
)

if(AMH_DEFAULT_CLOUD_ORIGIN)
  file(WRITE "${CMAKE_CURRENT_BINARY_DIR}/amh_build_config.h"
    "#pragma once\n#define AMH_DEFAULT_CLOUD_ORIGIN \"${AMH_DEFAULT_CLOUD_ORIGIN}\"\n")
  if(MSVC)
    target_compile_options(AMH-Accounting PRIVATE "/FI${CMAKE_CURRENT_BINARY_DIR}/amh_build_config.h")
  else()
    target_compile_options(AMH-Accounting PRIVATE "-include" "${CMAKE_CURRENT_BINARY_DIR}/amh_build_config.h")
  endif()
endif()

target_include_directories(AMH-Accounting PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/src
  ${CMAKE_CURRENT_BINARY_DIR}
)

target_link_libraries(AMH-Accounting PRIVATE
  ws2_32
  winhttp
  winspool
  gdiplus
  gdi32
  user32
  ole32
  oleaut32
  shlwapi
  shell32
  advapi32
)

if(MSVC)
  # resources.rc already embeds app.manifest (1 24); disable MSVC's default manifest to prevent CVT1100.
  set_property(TARGET AMH-Accounting APPEND_STRING PROPERTY LINK_FLAGS " /MANIFEST:NO")
endif()

if(MINGW)
  target_link_options(AMH-Accounting PRIVATE -static -static-libgcc -static-libstdc++)
endif()
