// Login / sign-up popup shared by every public page (home, FAQs, Get Support, Learn More).
// script.js calls injectLoginModals() so the popup only has to be written once.
function injectLoginModals() {
    if (document.getElementById('id01')) return;

    document.body.insertAdjacentHTML('beforeend', `
    <div id="id01" class="modal">
      <form class="modal-content animate" id="loginForm" method="post" onsubmit="return false;">
        <div class="imgcontainer">
          <span class="close" id="closeBtn" title="Close Modal">&times;</span>
          <img src="images/sti%20cares.png" alt="STI Cares logo" class="avatar">
        </div>

        <div class="container">
          <label for="portalRole"><b>Sign in to</b></label>
          <select id="portalRole" name="portalRole" style="width:100%;padding:12px;margin:6px 0 16px;border:1px solid #ccc;font:inherit;">
            <option value="student">Student Portal</option>
            <option value="counselor">Guidance Counselor Portal</option>
          </select>
          <label for="studEmail"><b>School Email</b></label>
          <input type="email" placeholder="Enter your school email" id="studEmail" name="studEmail" required>
          <small id="emailHint" style="display:none; color:#64748b; margin:-8px 0 14px; font-size:0.8rem;"></small>

          <div id="nameWrap" style="display:none;">
            <label for="fullName"><b>Full Name</b></label>
            <input type="text" placeholder="Enter your full name" id="fullName" name="fullName" maxlength="60" autocomplete="name">
          </div>

          <div id="passwordWrap">
            <label for="password"><b>Password</b></label>
            <div class="password-wrapper">
              <input type="password" placeholder="Enter Password" id="password" name="psw" required>
              <span class="eye-icon" id="eye-icon">
                <i class="fa-solid fa-eye"></i>
              </span>
            </div>
          </div>

          <div id="codeWrap" style="display:none;">
            <label for="otpCode"><b>Verification Code</b></label>
            <input type="text" placeholder="Enter the code from your email" id="otpCode" name="otpCode" inputmode="numeric" autocomplete="one-time-code" maxlength="10">
          </div>

          <div id="confirmWrap" style="display:none;">
            <label for="confirmPassword"><b>Confirm Password</b></label>
            <input type="password" placeholder="Re-enter Password" id="confirmPassword" name="confirmPsw">
          </div>

          <button type="submit" id="authSubmitBtn">Login</button>
          <label>
            <input type="checkbox" checked="checked" id="rememberMe" name="remember"> Remember me
          </label>
        </div>

        <div class="container" style="background-color:#f1f1f1">
          <button type="button" class="cancelbtn" id="cancelBtn">Cancel</button>
          <span class="psw"><span id="toggleText">New student?</span> <a href="#" id="toggleAuthMode">Sign up</a><br><a href="#" id="emailCodeLink">Email me a login code</a><a href="#" id="resendCodeLink" style="display:none;">Resend code</a></span>
        </div>
      </form>
    </div>

    <div id="errorModal" class="modal">
      <div class="modal-content animate error-box">
        <div class="imgcontainer">
          <span class="close" id="closeErrorBtn" title="Close Modal">&times;</span>
        </div>
        <div class="container error-body">
          <div class="error-icon" id="errorIcon">⚠️</div>
          <h2 id="errorTitle">Incorrect Email or Password</h2>
          <p id="errorText">Invalid Student Email or Password. Please try again.</p>
          <button type="button" id="errorOkBtn" class="error-btn">OK</button>
        </div>
      </div>
    </div>`);
}
