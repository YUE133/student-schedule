@echo off
rem ===========================================================================
rem  Build the signed release APK for the Android app.
rem
rem  Double-click it, or run it from a terminal. Everything is relative to this
rem  file, so it can be copied anywhere as long as it stays next to package.json.
rem
rem  Output:
rem      android\app\build\outputs\apk\release\app-release.apk
rem
rem  Notes:
rem  - JAVA_HOME / ANDROID_HOME are set here instead of in the system
rem    environment, so nothing outside this window is touched.
rem  - This script only prints ASCII on purpose: a Chinese Windows console
rem    defaults to GBK and would turn any Chinese text into garbage.
rem ===========================================================================

setlocal
cd /d "%~dp0"

set "JAVA_HOME=%USERPROFILE%\jdk-21"
set "ANDROID_HOME=%USERPROFILE%\Android\Sdk"
set "ANDROID_SDK_ROOT=%USERPROFILE%\Android\Sdk"

if not exist "%JAVA_HOME%\bin\java.exe" (
  echo [ERROR] JDK not found at %JAVA_HOME%
  exit /b 1
)
if not exist "%ANDROID_HOME%\platforms\android-36" (
  echo [ERROR] Android SDK platform 36 not found at %ANDROID_HOME%
  exit /b 1
)

echo [1/3] building web bundle for android ...
call npm run build:android
if errorlevel 1 goto fail

echo.
echo [2/3] syncing the bundle into the android project ...
call npx cap sync android
if errorlevel 1 goto fail

echo.
echo [3/3] gradle assembleRelease ...
pushd android
call gradlew.bat assembleRelease --console=plain
if errorlevel 1 (
  popd
  goto fail
)
popd

echo.
echo ===========================================================
echo  DONE
echo  %~dp0android\app\build\outputs\apk\release\app-release.apk
echo ===========================================================
exit /b 0

:fail
echo.
echo ===========================================================
echo  FAILED - see the messages above
echo ===========================================================
exit /b 1
