cmake_minimum_required(VERSION 3.16)
project(AMHAccountingDesktop VERSION 2.35.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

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

target_include_directories(AMH-Accounting PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/src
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

if(MINGW)
  target_link_options(AMH-Accounting PRIVATE -static -static-libgcc -static-libstdc++)
endif()
